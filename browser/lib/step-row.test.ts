import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type ShownCompletion } from "../../shared/schema/completions.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  type ShownRoadmap,
  type ShownStep,
  type StepState,
} from "../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { teammatesOf } from "./planned.ts";
import { planLine } from "./stage-line-plan.ts";
import { type Subject } from "./stage-subject.ts";
import {
  actionOfStep,
  agentsOfStep,
  entryOfStep,
  nextOfStep,
  nowOfStep,
  pullsOfStep,
} from "./step-row.ts";
import { namesOf } from "./steps.ts";

const at = "2026-03-10T10:00:00.000Z";
const coder = { id: "coder", name: "Coder" } as Bot;
const architect = { id: "architect", name: "Architect" } as Bot;

const pr = {
  ...{ number: 7, url: "https://github.com/example/app/pull/7" },
  ...{ title: "Change", branch: "work", baseRefName: "main", updatedAt: "" },
  ...{ intoDefault: true, mine: true },
  ...{ ci: "passed", review: "approved", mergeState: "allowed" },
} as PR;
const pull = { number: pr.number, url: pr.url };

const step = (
  state: StepState = { kind: "waiting" },
  more: Partial<ShownStep> = {},
): ShownStep => ({
  ...{ key: "own", taskId: "2", botId: coder.id, title: "Own", url: "" },
  ...{ direction: "", reason: "Because.", after: [], changes: [], state },
  launchId: "launch",
  ...more,
});
const before = step(
  { kind: "working" },
  { key: "before", taskId: "1", launchId: "launch-before" },
);
const planWith = (
  own: ShownStep,
  state: ShownRoadmap["state"] = { kind: "running", at },
): ShownRoadmap => ({
  ...{ id: "plan", projectId: "project", createdAt: at, version: "one" },
  ...{ state, steps: [before, own] },
});
const view = (more: Partial<Snapshot> = {}): Snapshot => ({
  ...{ agents: [], errors: {}, issues: [], prs: [], tasks: [] },
  bots: [coder, architect],
  ...more,
});
const agent = (id: string, more: Partial<Agent> = {}): Agent => ({
  ...{ id, orchestrator: "paseo", canStop: true, canOpen: false, title: id },
  ...{ provider: "codex", status: "running", updatedAt: at, taskId: "2" },
  progress: { kind: "working" },
  ...more,
});
const run = (more: Partial<ShownRun>): ShownRun => ({
  ...{ id: "launch", projectId: "project", taskId: "2", title: "Own" },
  ...{ createdAt: at, steps: [], state: { kind: "waiting", step: "code" } },
  ...more,
});
const withRun = (more: Partial<ShownRun>) =>
  view({
    workflows: { runs: [run(more)] } as unknown as Snapshot["workflows"],
  });
const withDesign = (more: Partial<ShownDesign>) =>
  view({
    designs: [
      {
        ...{ id: "design", builder: { requestId: "launch" } },
        designer: { agentId: "designer", orchestrator: "paseo" },
        state: { kind: "working" },
        ...more,
      } as ShownDesign,
    ],
  });
const states = {
  proposed: { kind: "proposed" },
  refused: { kind: "refused", at },
  stopped: { kind: "stopped", at },
  done: { kind: "done", at },
} as const;

const now = (
  own: ShownStep,
  data = view(),
  state?: ShownRoadmap["state"],
  pulls: PR[] = [],
) => {
  const plan = planWith(own, state);
  return nowOfStep(own, plan, namesOf(plan.steps), data, pulls);
};
const says = (...of: Parameters<typeof now>) => {
  const { text, tone, why } = now(...of);
  return why ? [text, tone, why] : [text, tone];
};
const act = (
  own: ShownStep,
  data = view(),
  state?: ShownRoadmap["state"],
  pulls: PR[] = [],
) => actionOfStep(own, planWith(own, state), data, pulls);
const next = (
  own: ShownStep,
  data = view(),
  agents: Agent[] = [],
  state?: ShownRoadmap["state"],
) =>
  nextOfStep(own, planWith(own, state), agents, data).map((mate) =>
    [mate.bot?.name, mate.label, mate.planned && "planned"].filter(Boolean),
  );

const waits = step(
  { kind: "waiting" },
  { after: [{ step: "before", until: "merged" }] },
);
const failed = step({ kind: "stopped", reason: "No account is signed in." });
const held = step({ kind: "held", reason: "It ended without an answer." });
const question = "Can it delete the photos?";
const asks: Block = {
  ...{ id: "block", step: "code", agentId: "one", updatedAt: at, at },
  ...{ said: "", why: "", events: [] },
  answer: {
    at,
    answers: [
      { answer: "ask", because: "loss", question, message: "", reason: "" },
    ],
  },
};

test("a step says one thing, for each of its states", () => {
  assert.deepEqual(says(waits), ["After step 1 is merged", "idle"]);
  assert.deepEqual(says(step()), ["Starts at once", "idle"]);
  const queued = step({ kind: "waiting", note: "Waits for a place" });
  assert.deepEqual(says(queued), ["Waits for a place", "idle"]);
  assert.deepEqual(says(step({ kind: "working" })), ["At work", "running"]);
  const working = step({ kind: "working", note: "Writing the code" });
  assert.deepEqual(says(working), ["Writing the code", "running"]);
  assert.deepEqual(says(step({ kind: "review" })), ["In review", "running"]);
  assert.deepEqual(says(step({ kind: "done" })), ["Done", "passed"]);
  assert.deepEqual(says(step({ kind: "left" })), ["Left out", "idle"]);
});

test("a step that failed or that needs the owner says why", () => {
  assert.deepEqual(says(failed), [
    ...["Needs you", "waiting", "No account is signed in."],
  ]);
  assert.deepEqual(says(held), [
    ...["Needs you", "waiting", "It ended without an answer."],
  ]);
  assert.deepEqual(says(step({ kind: "unconfirmed", reason: "No answer." })), [
    ...["Needs you", "waiting", "No answer."],
  ]);
});

test("a step that started early says which merge it waits for", () => {
  const own = step({ kind: "review" });
  const note = "Its code is ready. It waits for the merge of “Before”.";
  const local = { sends: [] } as unknown as ShownRun["local"];
  const data = (step: "update" | "open", more = {}) =>
    withRun({ local, state: { kind: "waiting", step, ...more } });
  assert.deepEqual(says(own, data("update", { note })), [
    ...["In review on this Mac", "running", note],
  ]);
  // Its agent gets the merged code.
  assert.equal(now(own, data("update")).why, "Getting the merged code.");
  assert.equal(now(own, data("open", { note })).why, undefined);
  // On top of the one before, nothing is merged yet.
  const top = (more = {}, stack = {}) =>
    says(
      own,
      withRun({
        pull: { number: 72, url: "https://github.com/o/r/pull/72" },
        stack: { number: 71, url: "https://github.com/o/r/pull/71", ...stack },
        state: { kind: "waiting", step: "update", ...more },
      }),
    )[0];
  assert.deepEqual(
    [top({ note }), top(), top({ note }, { merged: true })],
    [
      "Waiting for the merge of #71",
      "Getting the code of #71",
      "Getting the merged code",
    ],
  );
});

test("a step in a design or in a workflow has the words of the list", () => {
  const own = step({ kind: "review" });
  assert.equal(now(own, withDesign({})).text, "Writing the design");
  const code = withRun({ state: { kind: "waiting", step: "code" } });
  assert.equal(now(own, code).text, "Writing the code");
  // A design that is over leaves the words to the code.
  const over = withDesign({ state: { kind: "approved", at } });
  assert.equal(now(own, over).text, "In review");
});

test("a step that is ready says what still stops its merge", () => {
  const ready = step({ kind: "ready" }, { pull });
  const text = (pulls: PR[]) => now(ready, view(), undefined, pulls).text;
  assert.equal(text([pr]), "Ready to merge");
  assert.match(text([{ ...pr, ci: "failed" }]), /^Not ready to merge · ./);
  assert.equal(text([]), "Pull request open");
});

test("a plan that is over starts nothing and asks nothing", () => {
  for (const kind of ["refused", "stopped", "done"] as const) {
    assert.deepEqual(says(waits, view(), states[kind]), [
      ...["Not started", "idle"],
    ]);
    assert.deepEqual(says(failed, view(), states[kind]), [
      ...["Not started", "idle", "No account is signed in."],
    ]);
    // Its agent started, so its end still matters.
    assert.equal(says(held, view(), states[kind])[0], "Needs you");
    assert.equal(act(failed, view(), states[kind]), undefined);
    assert.equal(act(held, view(), states[kind]), undefined);
    assert.deepEqual(next(waits, view(), [], states[kind]), [
      ["Coder", "Not started", "planned"],
    ]);
  }
  assert.equal(
    now(waits, view(), states.proposed).text,
    "After step 1 is merged",
  );
});

test("only a step that needs the owner has an action", () => {
  for (const state of [
    ...([{ kind: "waiting" }, { kind: "working" }] as const),
    ...([{ kind: "review" }, { kind: "done" }, { kind: "left" }] as const),
  ])
    assert.equal(act(step(state), view(), undefined, [pr]), undefined);
  assert.deepEqual(act(failed), { kind: "retry" });
  assert.deepEqual(act(held), { kind: "retry" });
});

test("a step offers its merge only when Ducky can merge it", () => {
  const ready = step({ kind: "ready" }, { pull });
  assert.deepEqual(act(ready, view(), undefined, [pr]), { kind: "merge", pr });
  const red = { ...pr, ci: "failed" } as PR;
  assert.equal(act(ready, view(), undefined, [red]), undefined);
  assert.equal(act(ready), undefined);
  // It is a branch of this Mac.
  const here = step({ kind: "ready", here: true }, { pull });
  assert.equal(act(here, view(), undefined, [pr]), undefined);
});

test("a step with a question offers the answer, and not a new start", () => {
  const state = { kind: "waiting", step: "code", you: true } as const;
  assert.deepEqual(act(held, withRun({ state, blocks: [asks] })), {
    kind: "answer",
  });
  const designer = { kind: "missing", reason: "", asks: true } as const;
  // It can also ask inside its turn, so nobody looked at the question.
  for (const blocks of [[asks], undefined])
    assert.deepEqual(act(held, withDesign({ state: designer, blocks })), {
      kind: "answer",
    });
  const result = {
    ...{ id: "launch", taskId: "2" },
    events: [{ kind: "question", at, question, recommend: "No" }],
  } as unknown as ShownCompletion;
  assert.deepEqual(act(held, view({ completions: [result] })), {
    kind: "answer",
  });
  const other = { ...result, id: "another" };
  assert.deepEqual(act(held, view({ completions: [other] })), {
    kind: "retry",
  });
  // Its agent asks in its own conversation.
  const asking = agent("one", {
    ...{ launchId: "launch", status: "waiting", progress: { kind: "answer" } },
  });
  assert.deepEqual(act(held, view({ agents: [asking] })), {
    kind: "answer",
    entry: { kind: "Agent", value: asking },
  });
});

test("a step whose design waits for the owner offers to read it", () => {
  const data = withDesign({
    state: { kind: "review", version: "one", words: 40 },
  });
  assert.deepEqual(act(held, data), { kind: "design", missing: false });
  // Its designer left nothing to read, and the owner still decides.
  for (const failed of [true, undefined] as const)
    assert.deepEqual(
      act(held, withDesign({ state: { kind: "missing", reason: "", failed } })),
      { kind: "design", missing: true },
    );
});

test("a step that did not start shows who does it, the designer first", () => {
  assert.deepEqual(next(waits), [["Coder", "Planned", "planned"]]);
  const drawn = { ...waits, designerId: architect.id };
  assert.deepEqual(next(drawn), [
    ["Architect", "Planned", "planned"],
    ["Coder", "Planned", "planned"],
  ]);
  assert.deepEqual(next({ ...failed, designerId: architect.id }), [
    ["Architect", "Did not start", "planned"],
    ["Coder", "Planned", "planned"],
  ]);
  assert.deepEqual(next(failed), [["Coder", "Did not start", "planned"]]);
  const other = step({ kind: "stopped", reason: "", asks: true });
  assert.deepEqual(next(other), [["Coder", "Needs your choice", "planned"]]);
  const lost = step({ kind: "unconfirmed", reason: "" });
  assert.deepEqual(next(lost), [["Coder", "May have started", "planned"]]);
});

test("the coder stays planned while the designer works", () => {
  const own = step({ kind: "working" }, { designerId: architect.id });
  const designer = agent("designer", { launchId: "design" });
  assert.deepEqual(next(own, withDesign({}), [designer]), [
    ["Coder", "Planned", "planned"],
  ]);
});

test("a step whose agent is in the lists adds nobody", () => {
  const own = step({ kind: "working" });
  assert.deepEqual(
    next(own, view(), [agent("one", { launchId: "launch" })]),
    [],
  );
  // Orca gives no ID of the launch, but the record of the launch has the agent.
  const record = { requestId: "launch", agentId: "one" };
  const data = view({ assignments: [record] as Snapshot["assignments"] });
  assert.deepEqual(next(own, data, [agent("one")]), []);
  assert.deepEqual(next(step({ kind: "left" })), []);
});

test("a step has its own agent as soon as the overview has it", () => {
  const own = step({ kind: "working" });
  const [mine, other] = [agent("one", { launchId: "launch" }), agent("two")];
  const data = view({ agents: [mine] });
  const ids = (workers: Agent[]) =>
    agentsOfStep(own, workers, data).map((a) => a.id);
  assert.deepEqual(ids([other]), ["one", "two"]);
  assert.deepEqual(ids([agent("one")]), ["one"]);
  assert.deepEqual(next(own, data, [agent("one")]), []);
  assert.deepEqual(agentsOfStep(own, [other], view()), [other]);
});

test("a step whose agent just started is not one whose agent is gone", () => {
  const own = step({ kind: "working" });
  const says = (more: object) => {
    const record = { requestId: "launch", agentId: "one", ...more };
    return next(
      own,
      view({ assignments: [record] as Snapshot["assignments"] }),
    );
  };
  const createdAt = new Date().toISOString();
  assert.deepEqual(says({ createdAt }), [["Coder", "Starting"]]);
  // A tool had it in its list already.
  assert.deepEqual(says({ createdAt, listed: true }), [
    ["Coder", "Unavailable"],
  ]);
  assert.deepEqual(says({ createdAt: at }), [["Coder", "Unavailable"]]);
});

test("a step whose agent is gone still names who did it", () => {
  assert.deepEqual(next(step({ kind: "done" })), [["Coder", "Finished"]]);
  assert.deepEqual(next(step({ kind: "working" })), [["Coder", "Unavailable"]]);
  // Someone else of the task is there, which says enough.
  assert.deepEqual(next(step({ kind: "done" }), view(), [agent("two")]), []);
  // A deleted bot has no name.
  assert.deepEqual(next(waits, view({ bots: [] })), [["Planned", "planned"]]);
});

test("a step with five agents shows three and counts the others", () => {
  const own = step({ kind: "review" });
  const working = [1, 2, 3, 4, 5].map((n) =>
    agent("agent-" + n, n === 1 ? { launchId: own.launchId } : {}),
  );
  const mates = nextOfStep(own, planWith(own), working, view());
  const { shown, more } = teammatesOf(working, [], { next: mates });
  assert.deepEqual([shown.length, more], [3, 2]);
});

test("a step opens its task, or its work when no list has the task", () => {
  const own = step({ kind: "review" });
  const task = { id: "2", title: "Own", url: "" };
  assert.deepEqual(entryOfStep(own, [task], withRun({})), {
    kind: "Task",
    value: task,
  });
  assert.equal(entryOfStep(own, [], withRun({}))?.kind, "Workflow");
  assert.equal(entryOfStep(own, [], withDesign({}))?.kind, "Design");
  assert.equal(entryOfStep(own, [], view()), undefined);
});

test("a step shows its pull request after its merge too, and links to an unknown one", () => {
  const own = step({ kind: "done" }, { pull });
  const linked = { ...pr, number: 8, url: pr.url + "8", taskIds: ["2"] } as PR;
  assert.deepEqual(pullsOfStep(own, view(), [pr]), { prs: [pr] });
  assert.deepEqual(pullsOfStep(own, view(), []), { prs: [], link: pull });
  assert.deepEqual(pullsOfStep(step(), view(), [linked]), { prs: [] });
});

test("the line Plan of a task has its step, and nothing for a task without one", () => {
  const line = (plan: ShownRoadmap, taskId = "2") => {
    const overview = view({ roadmaps: [plan] });
    return planLine({ overview, view: overview, taskId } as Subject);
  };
  assert.deepEqual(line(planWith(waits)), {
    result: "Step 2 of 2 · After step 1 is merged",
    tone: undefined,
  });
  assert.deepEqual(line(planWith(failed)), {
    result: "Step 2 of 2 · Needs you",
    tone: "waiting",
  });
  assert.deepEqual(line(planWith(failed, states.stopped)), {
    result: "Step 2 of 2 · Stopped plan",
    tone: undefined,
  });
  assert.equal(line(planWith(waits), "3"), undefined);
});
