import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Snapshot } from "../schema/snapshot.ts";
import { type RunState, type ShownRun } from "../schema/workflows.ts";
import { stepLabel, stepNow } from "./run-step.ts";

type Asked = {
  state?: RunState;
  local?: Partial<NonNullable<ShownRun["local"]>>;
  // The message with the corrections, and how its agent is.
  agent?: string;
  progress?: { kind: string };
};

function says(id: "fix" | "review", { agent, progress, ...run }: Asked) {
  const steps = [{ id: "review" }, { id: "fix", requestId: "fixes" }];
  const whole = {
    ...{ id: "run", steps, state: { kind: "waiting", step: "review" } },
    ...run,
  } as unknown as ShownRun;
  const data = {
    agents: [{ id: "author", status: agent, progress }],
    assignments: agent
      ? ["last", "fixes"].map((requestId) => ({
          ...{ requestId, agentId: "author" },
        }))
      : [],
  } as unknown as Snapshot;
  const step = whole.steps.find((s) => s.id === id)!;
  return stepNow(whole, step, data);
}

const local = { sends: ["last"], correcting: 1, queued: 0 };

test("The step of the corrections says how its message goes", () => {
  const state = { kind: "waiting", step: "fix" } as const;
  assert.equal(says("fix", { local, state }), "waiting");
  assert.equal(says("fix", { local, state, agent: "done" }), "silent");
  assert.equal(says("fix", { local, state, agent: "running" }), "now");
  // The message is about the corrections only.
  const reviewing = { kind: "waiting", step: "review" } as const;
  assert.equal(says("review", { local, state: reviewing }), "now");
});

test("A step says that it needs the owner", () => {
  const state = { kind: "waiting", step: "fix" } as const;
  const progress = { kind: "needs-you" };
  assert.equal(
    says("fix", { local, state, agent: "done", progress }),
    "needs-you",
  );
  const asked = { kind: "waiting", step: "review", you: true } as const;
  assert.equal(says("review", { local, state: asked }), "needs-you");
});

test("A step that a stopped workflow did not reach has not started", () => {
  const state: RunState = {
    ...{ kind: "stopped", step: "review" },
    ...{ reason: "It ended.", at: "2026-01-02T10:00:00.000Z" },
  };
  assert.equal(says("fix", { state }), "not-started");
});

test("A review with only improvements to read has nothing to correct", () => {
  const at = "2026-01-02T10:00:00.000Z";
  const ready = (toRead: number) =>
    says("fix", {
      state: { kind: "ready", at },
      local: { sends: [], correcting: 0, queued: 0, toRead },
    });
  assert.equal(ready(2), "nothing");
  assert.equal(ready(0), "skipped");
});

test("A step says in words what it does", () => {
  const words = (step: object, more: Record<string, unknown> = {}) => {
    const { queue, ...rest } = more;
    const run = {
      ...{ id: "run", steps: [{ id: "review", ...step }] },
      state: { kind: "waiting", step: "review", queue },
      ...rest,
    } as unknown as ShownRun;
    return stepLabel(run, run.steps[0], { agents: [] } as unknown as Snapshot);
  };
  const waits = (queue?: object) => words({ review: "waiting" }, { queue });
  assert.equal(waits(), "Waiting to start");
  assert.equal(waits({ tool: "paseo" }), "Waiting for the tool");
  assert.equal(waits({ account: {} }), "Waiting for the account");
  assert.equal(waits({ by: "project" }), "Waiting for room");
  assert.equal(waits({ by: "mac" }), "Waiting for room");
  assert.deepEqual(
    ["working", "done", "failed", "unsure"].map((review) => words({ review })),
    ["Working", "Finished", "Failed", "Check its agent"],
  );
  const stopped = { state: { kind: "stopped", step: "code" } };
  assert.equal(words({ review: "waiting" }, stopped), "Not started");
  assert.equal(words({}), "Now");

  const tests = { caught: 2, of: 3 };
  const reports = [{ id: "tests", state: "checked", tests }];
  const checks = { review: "done", requestId: "tests" };
  assert.equal(words(checks, { reports }), "2 of 3 bugs caught");
  // Not before it ended.
  assert.equal(words({ ...checks, review: "working" }, { reports }), "Working");
});
