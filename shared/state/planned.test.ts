import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../schema/agents.ts";
import { type Plan, type PlanState } from "../schema/plans.ts";
import { type DuckyProject } from "../schema/projects.ts";
import { type Progress } from "../schema/progress.ts";
import { type PR } from "../schema/pulls.ts";
import { type ShownRoadmap, type ShownStep } from "../schema/roadmaps.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Task } from "../schema/tasks.ts";
import {
  awaitedOf,
  plansAfter,
  plannedNote,
  plansOf,
  planSummary,
  reviewedOtherwise,
  stepsOf,
  teammatesOf,
} from "./planned.ts";
import { agentEntry, prEntry, taskEntry } from "./work.ts";
import { withServices } from "../services.ts";

const task = (id: string): Task => ({ id, title: "Task " + id, url: "" });

const pull = (number: number, repository = "Example/App"): PR => ({
  number,
  title: "Change " + number,
  url: `https://github.com/${repository}/pull/${number}`,
  branch: "topic",
  taskIds: ["1", "2"],
  review: "pending",
});

const plan = (id: string, more: Partial<Plan>, request = {}): Plan => ({
  id,
  title: "Task 1",
  awaited: "Another title",
  condition: { type: "pr", number: 31 },
  createdAt: "2026-01-01T00:00:00Z",
  state: { kind: "waiting" },
  ...more,
  request: {
    requestId: id,
    projectId: "app",
    profile: "auto",
    orchestrator: "paseo",
    provider: "codex",
    bot: { id: "cook", instructions: "" },
    instructions: "",
    prompt: "Work",
    ...request,
  },
});

const agent = (id: string, kind: Progress["kind"], minute = 0): Agent => ({
  id,
  title: id,
  orchestrator: "paseo",
  provider: "codex",
  canStop: true,
  canOpen: false,
  status: kind === "working" ? "running" : "done",
  updatedAt: `2026-01-01T00:${String(minute).padStart(2, "0")}:00Z`,
  progress: (kind === "pull" ? { kind, prNumber: 1 } : { kind }) as Progress,
});

const cook = {
  id: "cook",
  sourceId: "source",
  name: "Cook",
  picture: "bird" as const,
  kind: "implementer" as const,
  settings: {
    orchestrator: "paseo" as const,
    account: "one",
    provider: "codex" as const,
  },
  instructions: "",
  comments: false,
};

const overview = (...list: Plan[]) =>
  ({
    ...{ agents: [], prs: [], tasks: [], errors: {} },
    bots: [cook, { ...cook, id: "swift", name: "Swift" }],
    projects: [
      withServices({
        ...{ id: "app", sourceId: "source", name: "app" },
        ...{ workspaceId: "", workspaceName: "" },
        tasks: { tracker: "github" },
        repository: "example/app",
      }),
    ],
    plans: { paused: false, list },
  }) as Snapshot;

const ids = (plans: Plan[]) => plans.map((p) => p.id);

test("A task has the agents planned for it and for its pull requests", () => {
  const data = overview(
    plan("own", {}, { taskId: "1" }),
    plan("review", {}, { prNumber: 7 }),
    plan("other", {}, { taskId: "3" }),
    plan("unlisted", {}, { prNumber: 8 }),
  );
  const pulls = [pull(8, "example/other"), pull(7)];
  assert.deepEqual(ids(plansOf(task("1"), [], data, pulls)), ["own", "review"]);
  assert.deepEqual(ids(plansOf(task("2"), [], data, pulls)), ["review"]);
  assert.deepEqual(ids(plansOf(task("3"), [], data, pulls)), ["other"]);
});

test("A plan with a design is over once its designer runs", () => {
  const data = overview(
    plan(
      "own",
      {},
      { taskId: "1", designer: { requestId: "design" } as never },
    ),
  );
  const agents = [{ launchId: "design" }] as Agent[];
  assert.deepEqual(ids(plansOf(task("1"), [], data, [])), ["own"]);
  assert.deepEqual(ids(plansOf(task("1"), agents, data, [])), []);
});

test("A pull request that only the task names counts too", () => {
  const data = overview(plan("review", {}, { prNumber: 7 }));
  const lonely = { ...pull(7), taskIds: [] };
  const named = { ...task("9"), prUrls: [lonely.url.toLowerCase()] };
  assert.deepEqual(ids(plansOf(named, [], data, [lonely])), ["review"]);
  assert.deepEqual(ids(plansOf(task("9"), [], data, [lonely])), []);
});

test("A task keeps a planned agent whose pull request closed", () => {
  const closed = { kind: "stopped", reason: "Closed" } as const;
  const data = overview(
    plan("review", { state: closed, taskIds: ["1", "2"] }, { prNumber: 7 }),
  );
  assert.deepEqual(ids(plansOf(task("2"), [], data, [])), ["review"]);
  assert.deepEqual(plansOf(task("3"), [], data, []), []);
});

test("A planned agent that started is only an agent", () => {
  const data = overview(plan("one", {}, { taskId: "1" }));
  const started = { ...agent("a", "working"), launchId: "one" };
  assert.deepEqual(plansOf(task("1"), [started], data, []), []);
  const another = { ...started, launchId: "two" };
  assert.deepEqual(ids(plansOf(task("1"), [another], data, [])), ["one"]);
});

test("An item names only the agents that still wait for it", () => {
  const stopped: PlanState = { kind: "stopped", reason: "Closed" };
  const data = overview(
    plan("merge", {}),
    plan("needs-me", { state: stopped }),
    plan("task", { condition: { type: "task", id: "example/app#5" } }),
    plan("agent", { condition: { type: "agent", id: "swift-1" } }),
  );
  assert.deepEqual(ids(plansAfter(prEntry(pull(31)), data)), ["merge"]);
  const elsewhere = pull(31, "example/other");
  assert.deepEqual(plansAfter(prEntry(elsewhere), data), []);
  assert.deepEqual(ids(plansAfter(taskEntry(task("example/app#5")), data)), [
    "task",
  ]);
  assert.deepEqual(
    ids(plansAfter(agentEntry(agent("swift-1", "working")), data)),
    ["agent"],
  );
  // GitHub gives the name of the repository with its capitals.
  assert.deepEqual(
    ids(plansAfter(prEntry(pull(31)), data, ["Example/App#5"])),
    ["merge", "task"],
  );
});

test("The list says what a planned agent waits for", () => {
  const data: Snapshot = {
    ...overview(),
    assignments: [
      {
        ...{ requestId: "r", projectId: "app", profile: "auto" },
        ...{ orchestrator: "paseo", provider: "codex", status: "started" },
        ...{ agentId: "swift-1", botId: "swift", createdAt: "" },
      },
    ],
  };
  const says = (more: Partial<Plan>) => planSummary(plan("p", more), data);
  assert.deepEqual(says({}), {
    label: "Cook is planned",
    detail: "Starts when #31 is merged",
  });
  const after = (id: string) =>
    says({ condition: { type: "agent", id } }).detail;
  assert.equal(after("swift-1"), "Starts when Swift finishes");
  assert.equal(after("unknown"), "Starts when Another title finishes");
  assert.equal(
    says({ condition: { type: "task", id: "5" } }).detail,
    "Starts when Another title is completed",
  );
  assert.deepEqual(
    says({ state: { kind: "stopped", reason: "#31 was closed." } }),
    { label: "Cook did not start", detail: "#31 was closed." },
  );
  const reason = "An agent already works on this task: “Work”.";
  assert.deepEqual(says({ state: { kind: "stopped", asks: true, reason } }), {
    label: "Cook needs your choice",
    detail: reason,
  });
  assert.equal(
    says({ afterOthers: true }).detail,
    "Starts when nobody works on this task any more",
  );
  assert.deepEqual(says({ state: { kind: "unconfirmed", reason: "Lost" } }), {
    label: "Cook may have started",
    detail: "Check Paseo",
  });
  assert.equal(awaitedOf(plan("p", {}), data).title, "Another title");
  const plans = { list: [], paused: true };
  assert.equal(
    plannedNote(plan("p", {}), { ...data, plans }),
    "Cook is planned for this task. Starts when #31 is merged (Another title). Planned starts are paused.",
  );
  const asks = { kind: "stopped", asks: true, reason } as const;
  assert.equal(
    plannedNote(plan("p", { state: asks }), { ...data, plans }),
    "Cook needs your choice. " + reason,
  );
});

const step = (key: string, more: Partial<ShownStep> = {}): ShownStep => ({
  ...{ key, taskId: "1", botId: "cook", title: "Task " + key, url: "" },
  ...{ direction: "", reason: "Because.", after: [], changes: [] },
  ...{ state: { kind: "waiting" }, launchId: "launch-" + key, ...more },
});

const withSteps = (kind: string, ...steps: ShownStep[]): Snapshot => ({
  ...overview(),
  roadmaps: [
    {
      ...{ id: "map", projectId: "app", createdAt: "", version: "one" },
      ...{ state: { kind, at: "" }, steps },
    } as ShownRoadmap,
  ],
});

test("A task has the steps of a plan that runs, until they start", () => {
  const reason = "Closed";
  const steps = [
    step("waits"),
    step("stopped", { state: { kind: "stopped", reason } }),
    step("lost", { state: { kind: "unconfirmed", reason } }),
    step("works", { state: { kind: "working" } }),
    step("held", { state: { kind: "held", reason } }),
    step("done", { state: { kind: "done" } }),
    step("left", { state: { kind: "left" } }),
    step("other", { taskId: "2" }),
  ];
  const of = (data: Snapshot, agents: Agent[] = []) =>
    stepsOf(task("1"), agents, data).map((s) => s.step.key);
  const running = withSteps("running", ...steps);
  assert.deepEqual(of(running), ["waits", "stopped", "lost"]);
  // The page can show the agent before the plan says that it started.
  const started = { ...agent("a", "working"), launchId: "launch-waits" };
  assert.deepEqual(of(running, [started]), ["stopped", "lost"]);
  for (const kind of ["proposed", "refused", "stopped", "done"])
    assert.deepEqual(of(withSteps(kind, ...steps)), []);
});

test("The list says what a step waits for, by its title", () => {
  const says = (more: Partial<ShownStep>, data?: Partial<Snapshot>) => {
    const all = withSteps("running", step("first"), step("next", more));
    const view = { ...all, ...data };
    return planSummary(stepsOf(task("1"), [], view)[1], view);
  };
  assert.deepEqual(says({ after: [{ step: "first", until: "merged" }] }), {
    label: "Cook is planned",
    detail: "Starts when the work of “Task first” is merged",
  });
  assert.equal(says({}).detail, "Starts at once");
  const lost = { kind: "unconfirmed", reason: "Nobody confirmed it." } as const;
  assert.deepEqual(says({ state: lost }), {
    label: "Cook may have started",
    detail: "Check Paseo",
  });
  assert.deepEqual(says({ state: lost }, { bots: [] }), {
    label: "A teammate that was deleted may have started",
    detail: "Nobody confirmed it.",
  });
});

const row = (
  agents: Agent[],
  plans: Plan[] = [],
  others?: Parameters<typeof teammatesOf>[2],
) => {
  const { shown, ...left } = teammatesOf(agents, plans, others);
  const names = shown.map((m) => {
    if (m.kind === "agent") return m.agent.id;
    if (m.kind === "plan") return m.plan.id;
    return m.kind === "chief" ? m.chief.id : m.next.id;
  });
  return { names, ...left };
};

test("A row starts with who needs the owner, then who works, then who is planned", () => {
  const stopped = plan("stopped", { state: { kind: "stopped", reason: "" } });
  const agents = [agent("open", "pull"), agent("works", "working")];
  assert.deepEqual(row(agents, [plan("waits", {}), stopped]), {
    names: ["stopped", "works", "waits"],
    more: 1,
    finished: 0,
  });
  assert.deepEqual(row([...agents, agent("asks", "answer")]).names, [
    "asks",
    "works",
    "open",
  ]);
});

test("A row has the Chief of Staff and the next agents of a step in the same order", () => {
  const chief = (tone: string) => ({
    ...{ id: "chief", tool: "paseo" as const },
    words: { label: "", tone },
  });
  const next = [{ id: "next", label: "Planned", planned: true }];
  const failed = [{ ...next[0], id: "failed", tone: "waiting" }];
  const agents = [agent("open", "pull"), agent("works", "working")];
  const names = (others: Parameters<typeof teammatesOf>[2]) =>
    row(agents, [], others).names;
  assert.deepEqual(names({ chief: chief("running"), next }), [
    "chief",
    "works",
    "next",
  ]);
  assert.deepEqual(names({ next: failed }), ["failed", "works", "open"]);
  const asks = row([agent("asks", "answer"), ...agents], [], {
    chief: chief("waiting"),
  });
  assert.deepEqual(asks, {
    names: ["chief", "asks", "works"],
    more: 1,
    finished: 0,
  });
});

test("A row counts the finished agents, unless there is nobody else", () => {
  const done = [1, 3, 2].map((n) => agent("done-" + n, "finished", n));
  assert.deepEqual(row([...done, agent("works", "working")]), {
    names: ["works"],
    more: 0,
    finished: 3,
  });
  assert.deepEqual(row(done), { names: ["done-3"], more: 0, finished: 2 });
  assert.deepEqual(row(done, [plan("waits", {})]), {
    names: ["waits"],
    more: 0,
    finished: 3,
  });
  assert.deepEqual(row([]), { names: [], more: 0, finished: 0 });
});

test("A new condition of a reviewer also counts for the agents that are planned with it", () => {
  const project = (id: string) =>
    ({ id, sourceId: "/ducky-test/" + id }) as unknown as DuckyProject;
  const request = {
    ...{ projectId: "app", workflow: { review: [{ bot: { id: "mouse" } }] } },
  };
  const list = [
    plan("counts", {}, request),
    plan("elsewhere", {}, { ...request, projectId: "site" }),
    // The owner chose that this one always reviews.
    plan("always", { always: ["mouse"] }, request),
    plan("lost", { state: { kind: "unconfirmed", reason: "Lost." } }, request),
    plan("alone", {}, { projectId: "app" }),
  ];
  const found = (rules?: string[]) =>
    reviewedOtherwise("/ducky-test/app", rules, {
      ...{ plans: { paused: false, list } },
      projects: ["app", "site"].map(project),
    }).map((p) => p.id);
  assert.deepEqual(found(["mouse"]), ["counts"]);
  assert.deepEqual(found(["cat"]), []);
  assert.deepEqual(found(), []);
});
