import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { speaksFor } from "../../shared/designs.ts";
import { toTryOf } from "../../shared/final.ts";
import { forOverview, withPaths } from "../../shared/history.ts";
import { progressOf } from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { followedAs, reviewedTogether } from "../../shared/workflows-runs.ts";
import { queue } from "./work.ts";

const uuid = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const before = "2026-01-01T00:00:00Z";
const ended = "2026-01-02T00:00:00Z";
const after = "2026-01-03T00:00:00Z";
// The run, its launch and its agent. `sent` is the launch of a later message.
const [id, sent] = [uuid(1), uuid(2)];

const agent = (more: Partial<Agent> = {}): Agent => ({
  ...{ id: "a", title: "Agent", provider: "claude", orchestrator: "orca" },
  ...{ canStop: false, canOpen: true, status: "done", updatedAt: before },
  progress: { kind: "unread" },
  ...more,
});

const launch = (requestId: string, agentId = "a"): Assignment => ({
  ...{ requestId, agentId, projectId: "app", taskId: "done" },
  ...{ orchestrator: "orca", profile: "auto", provider: "claude" },
  ...{ status: "started", createdAt: before, instructions: "" },
});

// A workflow that is over, and that nothing names yet.
const run = (more: Partial<ShownRun> = {}): ShownRun =>
  ({
    ...{ id, projectId: "app", taskId: "done", title: "Change" },
    ...{ createdAt: before, dismissed: true, steps: [] },
    state: { kind: "ready", at: ended },
    ...more,
  }) as ShownRun;

const block = {
  ...{ id: uuid(3), step: "review", agentId: "other", said: "", why: "" },
  ...{ at: before, updatedAt: before },
  events: [{ kind: "sent", at: before, requestId: sent, text: "Go on." }],
};

const design = {
  ...{ id: uuid(4), projectId: "app", taskId: "done", title: "Change" },
  ...{ path: "specs/a.md", createdAt: before, bots: [], steps: [] },
  builder: { requestId: id },
  designer: { agentId: "a" },
  opinion: { id: uuid(5), by: { agentId: "b" }, state: { kind: "done" } },
  state: { kind: "approved", at: ended },
} as unknown as ShownDesign;

const snapshot = (more: Partial<Snapshot>) =>
  ({
    ...{ agents: [agent()], prs: [], tasks: [], errors: {} },
    projects: [{ id: "app", sourceId: "/app", repository: "example/app" }],
    ...(more as object),
  }) as unknown as Snapshot;

const workflows = (...runs: ShownRun[]) => ({ saved: [], runs, merging: [] });

// An agent that reaches the workflow by one list only, with a launch that no step has.
const reached = (more: object) =>
  snapshot({
    assignments: [launch(sent)],
    workflows: workflows(run(more as Partial<ShownRun>)),
  });

const step = (more: object = {}) => ({
  steps: [{ id: "review" as const, requestId: id, ...more }],
});

const stepped = (run_: Partial<ShownRun>, more: Partial<Agent> = {}) =>
  snapshot({
    agents: [agent(more)],
    assignments: [launch(id)],
    workflows: workflows(run({ ...step(), ...run_ })),
  });

const cases: Record<string, Snapshot> = {
  "stopped at the reviews with a reviewer that still works": snapshot({
    // Its agent is not listed any more.
    assignments: [launch(id), launch(sent, "b")],
    workflows: workflows(
      run({
        state: { kind: "stopped", step: "review", at: ended, reason: "Stop" },
        steps: [
          { id: "review", requestId: id, review: "done", endedAt: before },
          { id: "review", requestId: sent, review: "working" },
        ],
      } as Partial<ShownRun>),
    ),
  }),
  "ready and merged": stepped({ result: {} } as Partial<ShownRun>),
  "merged, with something to try": snapshot({
    agents: [],
    workflows: workflows(
      run({
        checks: [
          {
            ...{ requestId: uuid(6), head: "a", base: "main", at: before },
            answer: { kind: "merge", at: before, reason: "", toTry: "Look." },
            events: [{ kind: "merged", at: ended, by: "ducky" }],
          },
        ],
      } as unknown as Partial<ShownRun>),
    ),
  }),
  "an agent that worked again after the end": stepped({}, { updatedAt: after }),
  "reached only by a check": reached({
    checks: [
      {
        ...{ requestId: uuid(6), head: "a", base: "main", at: before },
        events: [{ kind: "sent", at: before, requestId: sent, text: "Again." }],
      },
    ],
  }),
  "reached only by a block": reached({ blocks: [block] }),
  "reached only by a conflict": reached({
    conflicts: { by: "author", requestIds: [sent] },
  }),
  "reached only by a send": reached({ local: { sends: [sent] } }),
  "reached only by an update": reached({ updates: { ids: [sent] } }),
  "reached only by an improvement": reached({
    improved: [{ requestId: sent, findings: [] }],
  }),
  "a finished design with its opinion": snapshot({
    agents: [agent(), agent({ id: "b" })],
    assignments: [],
    designs: [design],
    workflows: workflows(),
  }),
  "not dismissed": snapshot({
    agents: [],
    workflows: workflows(
      run({
        dismissed: undefined,
        state: { kind: "stopped", step: "review", at: ended, reason: "Stop" },
      } as Partial<ShownRun>),
    ),
  }),
  "an open task": snapshot({
    tasks: [{ id: "done", title: "Change", url: "", completed: false }],
    workflows: workflows(run()),
  }),
  "the conversation of its Chief of Staff": snapshot({
    agents: [agent({ talk: id })],
    workflows: workflows(run()),
  }),
  "a repair of a branch that is still red": snapshot({
    workflows: workflows(run({ repair: "1234567" } as Partial<ShownRun>)),
  }),
};

// What the lists say about the work, which must not depend on what was left out.
const said = (data: Snapshot) => ({
  needs: queue(data).map(({ entry, reason }) => [
    entry.kind,
    "id" in entry.value && entry.value.id,
    reason,
    entry.kind === "Workflow" && toTryOf(entry.value),
  ]),
  agents: data.agents.map((a) => [
    progressOf(a),
    followedAs(a, data.workflows?.runs, data.assignments),
    reviewedTogether(a, data),
    speaksFor(a, data.designs),
  ]),
  runs: data.workflows?.runs.map((r) => r.id),
});

for (const [name, whole] of Object.entries(cases))
  test("The short overview says the same: " + name, () => {
    // As both are sent.
    const asSent = (data: unknown) => JSON.parse(JSON.stringify(data));
    const short = withPaths(asSent(forOverview(whole)));
    assert.deepEqual(asSent(said(short)), asSent(said(whole)));
  });
