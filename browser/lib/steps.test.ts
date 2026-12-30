import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  type ShownRoadmap,
  type ShownStep,
} from "../../shared/schema/roadmaps.ts";
import { stepLabel } from "../../shared/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  afterSteps,
  agentOfStep,
  agentsAtWork,
  approvalProblem,
  awaitable,
  earlierSteps,
  leadName,
  mainPlan,
  mergeNote,
  opensLate,
  namesOf,
  overNote,
  phaseOf,
  phasesOf,
  plannedTasks,
  roadmapsOf,
  startsWhen,
  stepOfWork,
  takenTasks,
  waitingFor,
} from "./steps.ts";
import { withServices } from "../../shared/services.ts";

const step = (key: string, more: Partial<ShownStep> = {}): ShownStep => ({
  key,
  taskId: "1",
  botId: "bot",
  direction: "",
  reason: "Because.",
  after: [],
  title: "Task " + key,
  url: "",
  changes: [],
  state: { kind: "waiting" },
  launchId: "launch-" + key,
  ...more,
});
const roadmap = (
  steps: ShownStep[],
  more: Partial<ShownRoadmap> = {},
): ShownRoadmap => ({
  id: "plan",
  projectId: "project",
  createdAt: "2026-03-10T10:00:00.000Z",
  version: "one",
  state: { kind: "proposed" },
  steps,
  ...more,
});
const view = (more: Partial<Snapshot>): Snapshot => ({
  agents: [],
  errors: {},
  prs: [],
  tasks: [],
  ...more,
});
const agent = (id: string, more: Partial<Agent> = {}): Agent => ({
  id,
  orchestrator: "paseo",
  canStop: true,
  canOpen: false,
  title: id,
  provider: "codex",
  status: "running",
  updatedAt: "",
  ...more,
});
const merged = (step: string) => ({ step, until: "merged" as const });
const finished = (step: string) => ({ step, until: "finished" as const });

test("a step says when it starts, also after a step of the plan that it changes", () => {
  const names = namesOf([step("a"), step("b")], [step("old")]);
  assert.equal(startsWhen([], names), "Starts at once");
  assert.equal(
    startsWhen([finished("a"), merged("b"), merged("old")], names),
    "Starts when the agent of step 1 finishes, the work of step 2 is merged, and the work of “Task old” is merged",
  );
});

test("a step that waits for many others names each one once", () => {
  const steps = ["a", "b", "c", "d", "e", "f"].map((key) => step(key));
  const names = namesOf(steps);
  assert.equal(
    startsWhen(
      [finished("a"), ...["b", "c", "d", "e", "f"].map(merged)],
      names,
    ),
    "Starts when the agent of step 1 finishes and the work of step 2, step 3, step 4, step 5, and step 6 is merged",
  );
  assert.equal(
    startsWhen(["a", "b", "c", "d", "e", "f"].map(finished), names),
    "Starts when the agents of step 1, step 2, step 3, step 4, step 5, and step 6 finish",
  );
});

test("the row of a step names only what it still waits for", () => {
  const steps = [
    step("a", { state: { kind: "done" } }),
    step("b", { state: { kind: "review" }, finished: true }),
    ...["c", "d", "e"].map((key) => step(key)),
  ];
  const says = (...after: ShownStep["after"]) =>
    afterSteps({ after }, steps, namesOf(steps));
  assert.equal(says(merged("c")), "After step 3 is merged");
  assert.equal(
    says(finished("c"), finished("d")),
    "After step 3 and step 4 finish",
  );
  assert.equal(
    says(finished("e"), merged("c"), merged("d")),
    "After step 3 and step 4 are merged and step 5 finishes",
  );
  // The agent of step 2 ended, and its pull request is still open.
  assert.equal(says(merged("a"), merged("b")), "After step 2 is merged");
  assert.equal(says(merged("a"), finished("b")), "Starts at once");
  // Nobody knows about a step that is not there.
  assert.match(says(merged("gone")), /^After /);
});

test("the merges that a plan waits for are in the order of the steps", () => {
  const steps = [
    step("a", { state: { kind: "ready" } }),
    step("b", { state: { kind: "working" } }),
    step("c", { after: [merged("b")] }),
    step("d", { after: [merged("a"), finished("c")] }),
  ];
  assert.equal(
    mergeNote(steps, namesOf(steps)),
    "Step 3 and step 4 wait until you merge the work of step 1 and step 2. Only you can merge.",
  );
  assert.equal(
    mergeNote(steps, namesOf(steps), true),
    "Step 3 and step 4 wait for the merge of the work of step 1 and step 2. Ducky merges after the final check, or asks you.",
  );
  // What started or was left out waits for nothing.
  const later = [
    steps[0],
    step("c", { after: [merged("a")], state: { kind: "left" } }),
    step("d", { after: [merged("a")], state: { kind: "working" } }),
  ];
  assert.equal(mergeNote(later, namesOf(later)), undefined);
});

test("a pull request on top of others waits until only one of them is left", () => {
  const code = (key: string) => ({ step: key, until: "code" as const });
  const steps = [step("a"), step("b"), step("c")];
  const both = [code("a"), code("b")];
  assert.equal(opensLate(both, steps, true), true);
  // With the first choice, each one waits for every merge.
  assert.equal(opensLate(both, steps, false), false);
  assert.equal(opensLate([code("a")], steps, true), false);
  assert.equal(opensLate([code("a"), merged("b")], steps, true), false);
  const over = [{ ...steps[0], state: { kind: "done" as const } }, steps[1]];
  assert.equal(opensLate(both, over, true), false);
  const one = [step("a"), step("b", { after: [code("a")] })];
  assert.equal(
    mergeNote(one, namesOf(one), false, true),
    "Step 2 can start before the merge of the work of step 1, and its pull request opens on top of it. Only you can merge.",
  );
  // With two before it, there is no single one to open on yet.
  const last = [...one, step("c", { after: both })];
  assert.equal(
    mergeNote(last, namesOf(last), false, true),
    "Step 2 can start before the merge of the work of step 1, and its pull request opens on top of it. Step 3 can start before the merge of the work of step 1 and step 2, and its pull request opens when only one of the steps before is not merged. Only you can merge.",
  );
});

test("a step that starts early still names the merge before its pull request", () => {
  const code = (key: string) => ({ step: key, until: "code" as const });
  const one = [step("a"), step("b", { after: [code("a")] })];
  assert.equal(
    mergeNote(one, namesOf(one)),
    "Step 2 can start before the merge of the work of step 1, but its pull request opens after it. Only you can merge.",
  );
  const both = [
    ...one,
    step("c", { after: [code("a")] }),
    step("d", { after: [merged("b")] }),
  ];
  assert.equal(
    mergeNote(both, namesOf(both), true),
    "Step 4 waits for the merge of the work of step 2. Step 2 and step 3 can start before the merge of the work of step 1, but their pull requests open after it. Ducky merges after the final check, or asks you.",
  );
  const over = [{ ...one[0], state: { kind: "done" as const } }, one[1]];
  assert.equal(mergeNote(over, namesOf(over)), undefined);
});

test("a long plan is summed up with numbers", () => {
  const chain = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      step("s" + i, {
        after: i ? [merged("s" + (i - 1))] : [],
        problem: "Its teammate is gone.",
      }),
    );
  const long = chain(30);
  assert.equal(
    mergeNote(long, namesOf(long)),
    "29 steps wait until you merge the work of 29 steps. Only you can merge.",
  );
  assert.equal(
    mergeNote(long, namesOf(long), true),
    "29 steps wait for the merge of the work of 29 steps. Ducky merges after the final check, or asks you.",
  );
  assert.equal(
    approvalProblem(roadmap(long), namesOf(long)),
    "Change or remove 30 steps first. The reason is above.",
  );
  const many = [
    ...["a", "b", "c", "d", "e", "f"].map((key) => step(key)),
    step("g", { after: ["a", "b", "c", "d", "e", "f"].map(merged) }),
  ];
  assert.equal(
    mergeNote(many, namesOf(many)),
    "Step 7 waits until you merge the work of 6 steps. Only you can merge.",
  );
  // What is merged already does not count.
  const some = many.map((s, i) =>
    i < 4 ? { ...s, state: { kind: "done" as const } } : s,
  );
  assert.equal(
    mergeNote(some, namesOf(some)),
    "Step 7 waits until you merge the work of step 5 and step 6. Only you can merge.",
  );
  // The few pull requests to merge first keep their names.
  const wide = [
    step("a"),
    ...chain(7).map((s) => ({ ...s, after: [merged("a")] })),
  ];
  assert.equal(
    mergeNote(wide, namesOf(wide)),
    "7 steps wait until you merge the work of step 1. Only you can merge.",
  );
});

test("the steps that are over are counted, those that were left out too", () => {
  const over = (done: number, left: number) =>
    overNote([
      ...Array.from({ length: done }, () =>
        step("a", { state: { kind: "done" } }),
      ),
      ...Array.from({ length: left }, () =>
        step("b", { state: { kind: "left" } }),
      ),
    ]);
  assert.equal(over(1, 0), "1 step done");
  assert.equal(over(12, 0), "12 steps done");
  assert.equal(over(11, 1), "11 steps done, 1 left out");
  assert.equal(over(0, 1), "1 step left out");
  assert.equal(over(0, 2), "2 steps left out");
});

test("a plan cannot be approved while a step or its message has a problem", () => {
  const names = namesOf([step("a"), step("b")]);
  assert.equal(approvalProblem(roadmap([step("a")]), names), false);
  const message = {
    ...{ agentId: "x", title: "Agent", text: "Go on.", reason: "It waits." },
    ...{ problem: "It works again.", state: { kind: "waiting" as const } },
  };
  assert.equal(
    approvalProblem(
      roadmap([step("a"), step("b", { problem: "Done." })], { message }),
      names,
    ),
    "Change or remove step 2 and the message first. The reason is above.",
  );
});

test("a step can wait for each other step that does not make a circle", () => {
  const steps = [
    step("a"),
    step("b", { after: [finished("a")] }),
    step("c", { after: [finished("b")] }),
    step("d"),
  ];
  const keys = (at: number) => awaitable(steps[at], steps).map((s) => s.key);
  assert.deepEqual(keys(0), ["d"]);
  assert.deepEqual(keys(1), ["d"]);
  assert.deepEqual(keys(2), ["a", "d"]);
  assert.deepEqual(keys(3), ["a", "b", "c"]);
});

test("a new version can name each step that it waits for, also one that is done", () => {
  const old = roadmap(
    [
      step("a", { state: { kind: "done" } }),
      step("b", { state: { kind: "done" } }),
      step("c", { state: { kind: "working" } }),
      step("d"),
      step("e"),
    ],
    { id: "old", state: { kind: "running", at: "2026-03-10T10:00:00.000Z" } },
  );
  const next = roadmap([step("e"), step("f", { after: [merged("a")] })], {
    state: { kind: "proposed", revises: "old" },
  });
  const earlier = earlierSteps(next, view({ roadmaps: [old, next] }));
  assert.deepEqual(
    earlier.map((s) => s.key),
    ["a", "c"],
  );
});

test("the agents at work include those that the workflow of a step started", () => {
  const plan = roadmap([
    step("a", { launchId: "run" }),
    step("b", { state: { kind: "working" } }),
    step("c"),
  ]);
  const launch = (requestId: string, agentId: string) => ({
    ...{ requestId, agentId, projectId: "project", profile: "auto" as const },
    ...{ orchestrator: "paseo" as const, provider: "codex" as const },
    ...{ createdAt: "", status: "started" as const },
  });
  const data = view({
    agents: [
      agent("author", { status: "done" }),
      agent("reviewer"),
      agent("second", { launchId: "launch-b", status: "waiting" }),
      agent("other"),
    ],
    assignments: [launch("run", "author"), launch("review", "reviewer")],
    workflows: {
      saved: [],
      runs: [
        {
          ...{ id: "run", projectId: "project", taskId: "1", title: "Task a" },
          ...{ createdAt: "", state: { kind: "waiting", step: "review" } },
          steps: [
            { id: "code", requestId: "run" },
            { id: "review", requestId: "review" },
          ],
        },
      ],
    },
  });
  assert.deepEqual(
    agentsAtWork(plan, data).map((a) => a.id),
    ["reviewer", "second"],
  );
});

test("the agent of a step is its designer until its code starts", () => {
  const plan = roadmap([step("a", { state: { kind: "working" } })]);
  const { launchId } = plan.steps[0];
  const data = (code: boolean) =>
    view({
      agents: [
        agent("designer"),
        ...(code ? [agent("builder", { launchId, status: "done" })] : []),
      ],
      designs: [
        {
          builder: { requestId: launchId },
          designer: { agentId: "designer", orchestrator: "paseo" },
        } as ShownDesign,
      ],
    });
  assert.equal(agentOfStep(plan.steps[0], data(false))?.id, "designer");
  assert.equal(agentOfStep(plan.steps[0], data(true))?.id, "builder");
  // Its design can still change after that.
  for (const code of [false, true])
    assert.deepEqual(
      agentsAtWork(plan, data(code)).map((a) => a.id),
      ["designer"],
    );
});

test("only the steps that did not start go on without a step that is left out", () => {
  const plan = roadmap([
    step("a", { state: { kind: "held", reason: "It failed." } }),
    step("b", { after: [finished("a")] }),
    step("c", { after: [finished("a")], state: { kind: "working" } }),
    step("d", { after: [finished("b")] }),
  ]);
  assert.deepEqual(
    waitingFor("a", plan).map((s) => s.key),
    ["b"],
  );
});

test("a project shows its proposal first, with its steps in the order of the work", () => {
  const running = roadmap([step("a")], {
    id: "running",
    state: { kind: "running", at: "" },
  });
  const proposed = roadmap([step("b", { after: [merged("a")] }), step("a")]);
  const other = roadmap([step("a")], { id: "other", projectId: "else" });
  const shown = roadmapsOf(
    "project",
    view({ roadmaps: [running, other, proposed] }),
  );
  assert.deepEqual(
    shown.map((r) => [r.id, r.steps.map((s) => s.key)]),
    [
      ["plan", ["a", "b"]],
      ["running", ["a"]],
    ],
  );
});

test("a plan names the teammate that talks about its project", () => {
  const bot = (id: string, name: string) => ({
    ...{ id, name, sourceId: "source", picture: "duck" as const },
    ...{ kind: "chief" as const, instructions: "", comments: false },
    settings: {
      ...{ orchestrator: "paseo" as const, account: "one" },
      provider: "codex" as const,
    },
  });
  const data = view({
    projects: [
      withServices({
        ...{ id: "project", name: "Project", repository: "example/tools" },
        ...{ sourceId: "source", workspaceId: "", workspaceName: "" },
        tasks: { tracker: "github" },
      }),
    ],
    bots: [bot("one", "First"), bot("two", "Second")],
    chats: [
      {
        ...{ id: "chat", projectId: "project", botId: "two" },
        ...{ orchestrator: "paseo", state: { kind: "open" } },
      },
    ],
  });
  assert.equal(leadName("project", data), "Second");
  assert.equal(leadName("project", { ...data, chats: [] }), "First");
  assert.equal(leadName("project", view({})), "The Chief of Staff");
});

const at = "2026-03-10T10:00:00.000Z";
const everyState = [
  step("a", { taskId: "1", state: { kind: "done" } }),
  step("b", { taskId: "2", state: { kind: "working" } }),
  step("c", { taskId: "3", state: { kind: "review" } }),
  step("d", { taskId: "4", state: { kind: "stopped", reason: "No account." } }),
  step("e", { taskId: "5", state: { kind: "held", reason: "It failed." } }),
  step("f", { taskId: "6", state: { kind: "ready" } }),
  step("g", { taskId: "7" }),
  step("h", { taskId: "8", state: { kind: "left" } }),
];
const inState = (state: ShownRoadmap["state"], steps = everyState) =>
  roadmap(steps, { state });

test("a plan says in words how far its steps are", () => {
  const words = (plan: ShownRoadmap) => phasesOf(plan, []).map((p) => p.text);
  const running = inState({ kind: "running", at });
  assert.deepEqual(words(running), [
    ...["1 done", "2 at work", "2 need you", "2 wait", "1 left out"],
  ]);
  assert.deepEqual(
    words({ ...running, steps: [everyState[3], everyState[6]] }),
    ["1 needs you", "1 waits"],
  );
  // Nothing asks the owner before the plan is approved.
  assert.deepEqual(
    words(inState({ kind: "proposed" }, [step("a"), step("b")])),
    ["2 wait"],
  );
});

test("a step is ready to merge only once its pull request can be merged", () => {
  const pull = { number: 7, url: "https://github.com/example/app/pull/7" };
  const ready = step("a", { state: { kind: "ready" }, pull });
  const plan = inState({ kind: "running", at }, [ready]);
  const pr = {
    ...{ ...pull, title: "Change", branch: "work", baseRefName: "main" },
    ...{ intoDefault: true, mine: true, updatedAt: "" },
    ...{ ci: "passed", review: "approved", mergeState: "allowed" },
  } as PR;
  const says = (prs: PR[]) => phasesOf(plan, prs).map((p) => p.text);
  assert.equal(stepLabel(ready, [pr]).label, "Ready to merge");
  assert.deepEqual(says([pr]), ["1 ready to merge"]);
  assert.deepEqual(says([]), ["1 waits"]);
});

test("a stopped plan asks nothing, and says which steps never started", () => {
  const stopped = inState({ kind: "stopped", at });
  assert.deepEqual(
    everyState.map((s) => phaseOf(s, stopped, [])),
    [...["done", "works", "works", "never", "waits", "waits", "never"], "left"],
  );
  assert(phasesOf(stopped, []).some((p) => p.text === "2 not started"));
});

test("the plan at work comes before a new version of it, and a refused one never", () => {
  const refused = inState({ kind: "refused", at });
  const done = inState({ kind: "done", at });
  const stopped = inState({ kind: "stopped", at });
  const proposed = inState({ kind: "proposed" });
  const running = inState({ kind: "running", at });
  const all = [refused, done, stopped, proposed, running];
  for (const first of [running, proposed, stopped, done])
    assert.equal(mainPlan(all.slice(0, all.indexOf(first) + 1)), first);
  assert.equal(mainPlan([refused]), undefined);
});

test("the tasks of a plan are those of its steps that are not over", () => {
  const left = ["2", "3", "4", "5", "6", "7"];
  for (const kind of ["running", "proposed"] as const)
    assert.deepEqual([...plannedTasks([inState({ kind, at })])], left);
  for (const kind of ["stopped", "done", "refused"] as const)
    assert.equal(plannedTasks([inState({ kind, at })]).size, 0);
});

test("a task whose step is done is not free, also after the plan", () => {
  const done = step("a", { taskId: "1", state: { kind: "done" } });
  const left = step("b", { taskId: "2", state: { kind: "left" } });
  const waits = step("c", { taskId: "3" });
  const taken = (state: ShownRoadmap["state"]) => [
    ...takenTasks([roadmap([done, left, waits], { state })]),
  ];
  assert.deepEqual(taken({ kind: "running", at }), ["1", "3"]);
  assert.deepEqual(taken({ kind: "stopped", at }), ["1"]);
});

test("a task has the step of the plan at work before that of another plan", () => {
  const plan = (id: string, state: ShownRoadmap["state"]) =>
    roadmap(
      [
        step("b", { taskId: "2", after: [merged("a")] }),
        step("a", { taskId: "1" }),
      ],
      { id, state },
    );
  const roadmaps = [
    plan("refused", { kind: "refused", at }),
    plan("proposed", { kind: "proposed" }),
    plan("running", { kind: "running", at }),
  ];
  const find = (work: Parameters<typeof stepOfWork>[0], from = roadmaps) => {
    const found = stepOfWork(work, view({ roadmaps: from }));
    return found && [found.plan.id, found.step.key, found.number];
  };
  assert.deepEqual(find({ taskId: "2" }), ["running", "b", 2]);
  assert.deepEqual(find({ taskId: "1" }, roadmaps.slice(0, 2)), [
    ...["proposed", "a", 1],
  ]);
  // Work without a task is found by its launch.
  assert.deepEqual(find({ workId: "launch-b" }), ["running", "b", 2]);
  assert.equal(find({ taskId: "3", workId: "launch-b" }), undefined);
  assert.equal(find({}), undefined);
});
