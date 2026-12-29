import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  type DesignState,
  type OpinionState,
  type ShownDesign,
} from "../../shared/schema/designs.ts";
import { type Check } from "../../shared/schema/checks.ts";
import {
  type CompletionEvent,
  type ShownCompletion,
} from "../../shared/schema/completions.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type Plan, type PlanState } from "../../shared/schema/plans.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  type ShownRoadmap,
  type StepState,
} from "../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { endedAgents, resultItem } from "../../shared/completions.ts";
import { healthItem } from "../../shared/health.ts";
import { lessonItem } from "../../shared/lessons.ts";
import { roadmapItem } from "../../shared/roadmaps.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  type RunState,
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { assignedTaskIds, prAgents, taskIds } from "../../shared/links.ts";
import {
  agentEntry,
  busyTasks,
  designEntry,
  events,
  isApproved,
  key,
  label,
  linked,
  prEntry,
  stateLabel,
  projectFor,
  pullUrls,
  queue,
  reusableAgents,
  roadmapEntry,
  roadmapNeed,
  taskCheckout,
  taskEntry,
  taskNote,
  taskState,
  withWorkflow,
} from "./work.ts";
import { lessonNeed } from "./lessonsWork.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { withProgress } from "../../shared/progress.ts";
import { withServices } from "../../shared/services.ts";

const pr = (repository: string, taskId: string): PR => ({
  number: 7,
  title: "Fix " + repository,
  url: "https://github.com/" + repository + "/pull/7",
  branch: "topic",
  taskIds: [taskId],
  ci: "passed",
  review: "changes",
});
const task = (id: string): Task => ({ id, title: "Task " + id, url: "" });
const agent: Agent = {
  orchestrator: "paseo",
  canStop: true,
  canOpen: false,
  id: "agent",
  title: "Working",
  provider: "codex",
  updatedAt: "",
  status: "running",
  prNumber: 7,
  prRepository: "example/tools",
  taskLinks: [{ taskId: "42", via: "request" }],
};
const checkout = pr("example/checkout", "99");
const tools = pr("example/tools", "42");
const data: Snapshot = {
  agents: [agent],
  tasks: [task("99"), task("42")],
  // Checkout first is the order that used to win a number-only match.
  prs: [checkout, tools],
  issues: [],
  errors: {},
};

test("An agent links to its own repository's PR and task, whatever the list order", () => {
  for (const prs of [data.prs, [...data.prs].reverse()]) {
    const records = linked(agentEntry(agent), { ...data, prs });
    assert.deepEqual(
      records.map((e) => (e.kind === "PR" ? e.value.url : e.kind + e.value.id)),
      ["Task42", tools.url],
    );
  }
});

test("A PR lists only the agents bound to its repository", () => {
  assert.deepEqual(
    linked(prEntry(checkout), data).filter((e) => e.kind === "Agent"),
    [],
  );
  assert.equal(
    linked(prEntry(tools), data).filter((e) => e.kind === "Agent").length,
    1,
  );
});

test("A task offers only its own agents that can get a message now", () => {
  const project: DuckyProject = withServices({
    id: "5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a11",
    name: "Tools",
    repository: "example/tools",
    workspaceName: "Main",
    workspaceId: "main",
    sourceId: "p1",
    tasks: { tracker: "asana", kind: "project", id: "345" },
  });
  const on = (id: string, taskId: string, status: Agent["status"]): Agent => ({
    ...agent,
    id,
    status,
    taskLinks: [{ taskId, via: "agent" }],
    workspace: { id: "tree-" + id, name: id },
  });
  const agents = [
    on("idle", "42", "idle"),
    on("finished", "42", "done"),
    on("busy", "42", "running"),
    on("other", "99", "done"),
  ];
  const view: Snapshot = {
    ...data,
    agents,
    projects: [project],
    assignments: agents.map((a) => ({
      requestId: a.id,
      projectId: project.id,
      profile: "auto",
      provider: "codex",
      orchestrator: "paseo",
      instructions: "",
      includeRelated: false,
      prompt: "",
      status: "started",
      agentId: a.id,
      workspaceId: a.workspace?.id,
      createdAt: "",
    })),
  };
  const ids = (taskId?: string) =>
    reusableAgents(view, project.id, taskId).map((a) => a.id);
  assert.deepEqual(ids("42"), ["idle", "finished"]);
  assert.deepEqual(ids("99"), ["other"]);
  assert.deepEqual(ids("7"), []);
  assert.deepEqual(ids(), ["idle", "finished", "other"]);
});

test("Agents on two PRs of one task stay on their own, and the task lists both", () => {
  const { prNumber: _, prRepository: __, ...bare } = agent;
  const first = pr("example/tools", "42");
  const second = { ...first, number: 8, url: first.url.replace(/7$/, "8") };
  const on = (id: string, more: Partial<Agent>): Agent => ({
    ...bare,
    id,
    taskId: "42",
    ...more,
  });
  const view: Snapshot = {
    ...data,
    prs: [first, second],
    agents: [
      on("a", { prNumber: 7, branchPRs: [first.url] }),
      on("b", { prNumber: 8, branchPRs: [second.url] }),
      on("none", {}),
    ],
  };
  const ids = (value: PR, all = view) =>
    linked(prEntry(value), all).flatMap((e) =>
      e.kind === "Agent" ? [e.value.id] : [],
    );
  assert.deepEqual([ids(first), ids(second)], [["a"], ["b"]]);
  assert.deepEqual(
    linked(taskEntry(task("42")), view).flatMap((e) =>
      e.kind === "Agent" ? [e.value.id] : [],
    ),
    ["a", "b", "none"],
  );
  assert.deepEqual(
    linked(agentEntry(view.agents[2]), view).map((e) => e.kind),
    ["Task"],
  );
  // With one PR for the task, only the agent without its own joins it. The PR
  // of "b" is not in this list, which does not make it an agent of the other.
  const single = { ...view, prs: [first] };
  assert.deepEqual(ids(first, single), ["a", "none"]);
  const unlisted = {
    ...single,
    agents: [on("c", { branchPRs: [second.url] })],
  };
  assert.deepEqual(ids(first, unlisted), []);
  // A PR that the agent names does not hide the one of its branch.
  const both = on("both", { prNumber: 7, branchPRs: [second.url] });
  const named = { ...view, agents: [both] };
  assert.deepEqual(
    [ids(first, named), ids(second, named)],
    [["both"], ["both"]],
  );
});

test("A PR lists its running agents first, then the most recent", () => {
  const rows = [
    ["undated", "idle", ""],
    ["old", "running", "2026-01-01T00:00:00Z"],
    ["recent", "waiting", "2026-01-03T00:00:00Z"],
    ["invalid", "done", "soon"],
    ["new", "running", "2026-01-02T00:00:00Z"],
    ["older", "done", "2026-01-01T00:00:00Z"],
  ] as const;
  const agents = rows.map(([id, status, updatedAt]) => ({
    ...agent,
    id,
    status,
    updatedAt,
  }));
  assert.deepEqual(
    prAgents({ ...data, agents })
      .get(tools.url)
      ?.map((a) => a.id),
    ["new", "old", "recent", "older", "undated", "invalid"],
  );
});

test("Same-numbered PRs in different repositories have distinct keys", () => {
  assert.notEqual(key(prEntry(checkout)), key(prEntry(tools)));
});

test("A task note links only the PR it names, not another repository's same-numbered PR", () => {
  const noted = { ...task("5"), prUrls: [checkout.url] };
  const tasksOf = (value: PR) =>
    linked(prEntry(value), { ...data, tasks: [noted] }).filter(
      (e) => e.kind === "Task",
    ).length;
  assert.equal(tasksOf(checkout), 1);
  assert.equal(tasksOf(tools), 0);
});

test("A matching name is only a suggestion, never an assignment", () => {
  const named: Agent = {
    ...agent,
    taskLinks: [{ taskId: "42", via: "name" }],
  };
  assert.deepEqual(taskIds(named, data), ["42"]);
  assert.deepEqual(assignedTaskIds(named, data), []);
  assert.deepEqual(assignedTaskIds(agent, data), ["42"]);
  const { prNumber: _, ...suggested } = named;
  const all = { ...data, agents: [suggested] };
  assert.deepEqual(
    linked(agentEntry(suggested), all).map((e) => e.kind),
    ["Task"],
  );
  assert.deepEqual(
    linked(prEntry(tools), all).map((e) => e.kind),
    ["Task"],
  );
});

test("A PR finds the project bound to its task's parent", () => {
  const project: DuckyProject = withServices({
    id: "p",
    name: "Parent",
    repository: "example/tools",
    sourceId: "tools",
    workspaceId: "w",
    workspaceName: "W",
    tasks: { tracker: "asana", kind: "task", id: "70" },
  });
  const child = { ...task("42"), parentId: "70" };
  const bound = { ...data, tasks: [child], projects: [project] };
  assert.equal(projectFor(prEntry(tools), bound)?.id, "p");
});

test("A PR belongs to its repository's GitHub project, unless its task names another", () => {
  const base = {
    name: "Tools",
    repository: "Example/Tools",
    sourceId: "tools",
    workspaceName: "W",
  };
  const issues: DuckyProject = withServices({
    ...base,
    id: "issues",
    workspaceId: "w1",
    tasks: { tracker: "github" },
  });
  const asana: DuckyProject = withServices({
    ...base,
    id: "asana",
    workspaceId: "w2",
    tasks: { tracker: "asana", kind: "project", id: "70" },
  });
  const child = { ...task("42"), projects: [{ id: "70", name: "Backlog" }] };
  const all = { ...data, tasks: [child], projects: [issues, asana] };
  assert.equal(projectFor(prEntry(tools), all)?.id, "asana");
  const unlinked = { ...tools, taskIds: [] };
  assert.equal(projectFor(prEntry(unlinked), all)?.id, "issues");
  assert.equal(projectFor(prEntry(checkout), all), undefined);
  assert.equal(
    projectFor(taskEntry(task("example/tools#7")), all)?.id,
    "issues",
  );
  assert.equal(projectFor(taskEntry(task("example/app#7")), all), undefined);
});

test("A task gives a checkout when all its projects share one", () => {
  const bound = (sourceId: string, id: string): DuckyProject =>
    withServices({
      id: sourceId + id,
      name: "Project " + id,
      repository: "example/app",
      sourceId,
      workspaceId: "main",
      workspaceName: "Main",
      tasks: { tracker: "asana", kind: "project", id },
    });
  const shared: Task = {
    ...task("42"),
    projects: ["1", "2"].map((id) => ({ id, name: "Project " + id })),
  };
  const checkoutOf = (...projects: DuckyProject[]) =>
    taskCheckout(shared, { ...data, projects });
  assert.equal(checkoutOf(bound("/app", "1"), bound("/app", "2")), "/app");
  assert.equal(checkoutOf(bound("/app", "1"), bound("/web", "2")), undefined);
  assert.equal(checkoutOf(bound("/app", "3")), undefined);
});

test("PR numbers name their repository only when a view holds several", () => {
  assert.equal(label(prEntry(tools), data), "tools #7");
  assert.equal(label(prEntry(tools), { prs: [tools] }), "#7");
  const twin = { ...tools, url: "https://github.com/other/tools/pull/7" };
  assert.equal(
    label(prEntry(tools), { prs: [tools, twin] }),
    "example/tools #7",
  );
});

test("A task is ready, blocked, or says nothing when Ducky cannot tell", () => {
  const related = (completed: boolean, unchecked = 0): Task["relations"] => ({
    blockedBy: {
      tasks: [{ id: "8", title: "First", url: "", completed }],
      unchecked,
    },
    blocking: { tasks: [], unchecked: 0 },
  });
  const quiet: Snapshot = { ...data, agents: [], prs: [] };
  const state = (more: Partial<Task>, view = quiet) => {
    const found = taskState({ ...task("42"), ...more }, view, busyTasks(view));
    return found && stateLabel(found);
  };
  const free = { relations: related(true) };
  const held = { relations: related(false) };
  assert.equal(state(free), "Ready");
  assert.equal(state(held), "Blocked by 1 task");
  assert.equal(state({ relations: related(false, 1) }), "Blocked by 2 tasks");
  assert.equal(state({ relations: related(true, 1) }), "Blocked by 1 task");
  assert.equal(state({}), undefined);
  for (const more of [free, held])
    assert.equal(state({ ...more, completed: true }), undefined);
  // Work that has started is not ready, but can still be blocked.
  const withPR = { ...quiet, prs: [tools] };
  const withAgent = (status: Agent["status"]) => ({
    ...quiet,
    agents: [{ ...agent, status }],
  });
  const launch = (status: "uncertain" | "failed"): Snapshot => ({
    ...quiet,
    assignments: [
      {
        requestId: crypto.randomUUID(),
        projectId: crypto.randomUUID(),
        orchestrator: "paseo",
        provider: "codex",
        profile: "auto",
        createdAt: "",
        taskId: "42",
        status,
      },
    ],
  });
  for (const view of [
    withPR,
    withAgent("running"),
    withAgent("waiting"),
    launch("uncertain"),
  ]) {
    assert.equal(state(free, view), undefined);
    assert.equal(state(held, view), "Blocked by 1 task");
  }
  assert.equal(state(free, withAgent("done")), "Ready");
  assert.equal(state(free, launch("failed")), "Ready");
  // Someone else's pull request, which has no task in the list.
  const elsewhere = { prUrls: ["https://github.com/example/tools/pull/9"] };
  assert.equal(state({ ...free, ...elsewhere }), undefined);
  // An agent or a pull request may be missing from these.
  for (const source of ["paseo", "orca", "github"]) {
    const failed = { ...quiet, errors: { [source]: "Down" } };
    assert.equal(state(free, failed), undefined);
    assert.equal(state(held, failed), "Blocked by 1 task");
  }
});

test("A task whose agent has an open pull request is not ready, even if the pull request does not name it", () => {
  const none = { tasks: [], unchecked: 0 };
  const free = {
    ...task("42"),
    relations: { blockedBy: none, blocking: none },
  };
  const pull = { ...pr("example/tools", "99"), isCrossRepository: false };
  const { prNumber: _, prRepository: __, ...bare } = agent;
  const done: Agent = { ...bare, status: "done", taskId: "42" };
  const requestId = crypto.randomUUID();
  const view = (more: Partial<Agent>, branch: string): Snapshot => ({
    ...data,
    agents: [{ ...done, ...more }],
    prs: [{ ...pull, branch }],
    assignments: [
      {
        requestId,
        projectId: crypto.randomUUID(),
        orchestrator: "paseo",
        provider: "codex",
        profile: "auto",
        createdAt: "",
        taskId: "42",
        agentId: done.id,
        status: "started",
      },
    ],
  });
  const state = (...views: Snapshot[]) =>
    taskState(free, views[0], busyTasks(...views))?.kind;
  const { number } = pull;
  const known = { prNumber: number, prRepository: "example/tools" };
  assert.equal(state(view(known, "other")), undefined);
  const search = { branch: "fix-search", branchRepository: "Example/Tools" };
  assert.equal(state(view(search, "fix-search")), undefined);
  // The branch that Ducky gave to the launch.
  assert.equal(state(view({}, "ducky/" + requestId)), undefined);
  // Its tool can add a number to it.
  assert.equal(state(view({}, `ducky/${requestId}-2`)), undefined);
  assert.equal(state(view({}, `ducky/${requestId}-2-fix`)), "ready");
  assert.equal(state(view(search, "other")), "ready");
  // A fork can have a branch of the same name.
  for (const branch of ["fix-search", "ducky/" + requestId]) {
    const prs = [{ ...pull, branch, isCrossRepository: true }];
    assert.equal(state({ ...view(search, branch), prs }), "ready");
  }
  // The same name in another repository, or on the default branch, is not its own.
  const elsewhere = { ...search, branchRepository: "example/checkout" };
  assert.equal(state(view(elsewhere, "fix-search")), "ready");
  assert.equal(state(view({ branch: "main" }, "main")), "ready");
  // A project's own data may lack the pull request that the overview has.
  const project = { ...view(search, "x"), prs: [] };
  const overview = { ...view({}, "fix-search"), agents: [] };
  assert.equal(state(project, overview), undefined);
});

test("An approved PR is ready when its CI passed or it has none", () => {
  const approved: PR = { ...tools, review: "approved" };
  assert.equal(isApproved(approved), true);
  assert.equal(isApproved({ ...approved, ci: undefined }), true);
  for (const ci of ["pending", "failed", "unknown"] as const)
    assert.equal(isApproved({ ...approved, ci }), false);
  assert.equal(isApproved({ ...approved, ci: undefined, draft: true }), false);
  assert.equal(isApproved({ ...tools, ci: undefined }), false);
});

test("An update shows the CI result only when the PR has one", () => {
  const updatedAt = "2026-01-01T00:00:00Z";
  const update = (ci: PR["ci"]) => {
    const prs = [{ ...tools, ci, updatedAt }];
    const [{ label, tone }] = events({ ...data, agents: [], prs });
    return { label, tone };
  };
  assert.deepEqual(update("passed"), {
    label: "#7 · CI passed",
    tone: "passed",
  });
  assert.deepEqual(update(undefined), { label: "#7", tone: "idle" });
});

test("A plan needs attention once Ducky cannot start it by itself", () => {
  const plan = (title: string, state: PlanState): Plan => ({
    id: crypto.randomUUID(),
    title,
    awaited: "Working",
    condition: { type: "agent", id: agent.id },
    request: {
      requestId: crypto.randomUUID(),
      projectId: crypto.randomUUID(),
      orchestrator: "paseo",
      provider: "codex",
      profile: "auto",
      instructions: "",
      prompt: "Do it",
    },
    createdAt: new Date().toISOString(),
    state,
  });
  const items = queue({
    ...data,
    plans: {
      paused: false,
      list: [
        plan("Held", { kind: "waiting", note: "Ducky cannot check Orca." }),
        plan("Refused", { kind: "stopped", reason: "The agent failed." }),
        plan("Unsure", { kind: "unconfirmed", reason: "No answer." }),
      ],
    },
  });
  assert.deepEqual(
    items.map((i) => [i.entry.value.title, i.reason]),
    [
      ["Refused", "Plan · Not started"],
      ["Unsure", "Plan · Unconfirmed"],
      ["Fix example/checkout", "Changes requested"],
      ["Fix example/tools", "Changes requested"],
    ],
  );
});

const quietFor = (days: number, more: Partial<PR> = {}): PR => ({
  ...tools,
  review: "pending",
  mine: true,
  updatedAt: new Date(Date.now() - days * 86400000).toISOString(),
  ...more,
});
const reasons = (...prs: PR[]) =>
  queue({ ...data, agents: [], prs }).map(({ reason, tone }) => [reason, tone]);

test("A PR with several reasons is listed once, the most urgent first", () => {
  const all: Partial<PR> = {
    ci: "failed",
    conflicts: true,
    review: "changes",
    reviewRequestedFromMe: true,
  };
  assert.deepEqual(reasons(quietFor(12, all)), [
    [
      "CI failed · Has conflicts · Changes requested · Review requested · No activity for 12 days",
      "failed",
    ],
  ]);
  assert.deepEqual(reasons(quietFor(0, { conflicts: true })), [
    ["Has conflicts", "waiting"],
  ]);
});

test("Conflicts and silence count for the owner's PRs, also drafts", () => {
  const stuck = { conflicts: true, draft: true };
  assert.deepEqual(reasons(quietFor(8, stuck)), [
    ["Has conflicts · No activity for 8 days", "waiting"],
  ]);
  for (const mine of [false, undefined])
    assert.deepEqual(reasons(quietFor(8, { ...stuck, mine })), []);
});

test("A PR is quiet from the seventh full day, until the owner hides it", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-10") });
  assert.deepEqual(reasons(quietFor(7 - 1 / 86400)), []);
  assert.deepEqual(reasons(quietFor(7)), [
    ["No activity for 7 days", "waiting"],
  ]);
  assert.deepEqual(reasons(quietFor(9.9)), [
    ["No activity for 9 days", "waiting"],
  ]);
  assert.deepEqual(reasons(quietFor(9, { quietHidden: true })), []);
  assert.deepEqual(reasons(quietFor(9, { updatedAt: undefined })), []);
  assert.deepEqual(
    reasons(quietFor(9, { quietHidden: true, conflicts: true })),
    [["Has conflicts", "waiting"]],
  );
});

test("An approved PR with conflicts is not ready", () => {
  const approved: PR = { ...tools, review: "approved" };
  assert.equal(isApproved({ ...approved, conflicts: false }), true);
  assert.equal(isApproved({ ...approved, conflicts: true }), false);
});

test("A task says that its pull requests have conflicts, or that they are being fixed", () => {
  const second: PR = {
    ...tools,
    number: 8,
    url: "https://github.com/example/tools/pull/8",
  };
  const fixing = (pr: PR) => ({ url: pr.url, state: "fixing" as const });
  const note = (view: Partial<Snapshot>, more: Partial<Task> = {}) => {
    const all = { ...data, agents: [], ...view };
    const found = taskNote({ ...task("42"), ...more }, all, busyTasks(all));
    return found && [found.text, found.tone];
  };
  const stuck = { ...tools, conflicts: true };
  const other = { ...second, conflicts: true };
  assert.equal(note({ prs: [tools] }), undefined);
  assert.equal(note({ prs: [{ ...checkout, conflicts: true }] }), undefined);
  assert.deepEqual(note({ prs: [stuck] }), ["Conflicts", "waiting"]);
  assert.deepEqual(note({ prs: [stuck], fixes: [fixing(stuck)] }), [
    "Fixing conflicts",
    "running",
  ]);
  assert.deepEqual(note({ prs: [stuck, other], fixes: [fixing(other)] }), [
    "Conflicts · Fixing conflicts",
    "waiting",
  ]);
  const blocking = {
    tasks: [{ id: "8", title: "First", url: "", completed: false }],
    unchecked: 0,
  };
  const relations = {
    blockedBy: blocking,
    blocking: { tasks: [], unchecked: 0 },
  };
  assert.deepEqual(note({ prs: [stuck] }, { relations }), [
    "Blocked by 1 task · Conflicts",
    "waiting",
  ]);
  assert.deepEqual(note({ prs: [stuck] }, { completed: true }), [
    "Conflicts",
    "waiting",
  ]);
});

test("A task needs attention when a fix left the conflicts", () => {
  const stuck = { ...tools, conflicts: true, review: "pending" as const };
  const tasks = (state: "fixing" | "remain", pr: PR = stuck) =>
    queue({
      ...data,
      agents: [],
      prs: [pr],
      fixes: [{ url: tools.url, state }],
    }).map(({ entry, reason }) => [key(entry), reason]);
  assert.deepEqual(tasks("remain"), [["Task:42", "Conflicts remain"]]);
  assert.deepEqual(tasks("fixing"), []);
  // The list of a project can already know better.
  assert.deepEqual(tasks("remain", { ...stuck, conflicts: false }), []);
});

test("Findings that an agent left without an answer need attention, once for each pull request", () => {
  const items = (more: Partial<Snapshot>, state: "nothing" | "done") =>
    queue({
      ...data,
      agents: [],
      prs: [{ ...tools, review: "pending" }],
      findings: [
        {
          url: tools.url,
          open: [1],
          requestId: crypto.randomUUID(),
          sent: {
            state,
            agentId: "author",
            resolved: 0,
            answered: 0,
            unanswered: 1,
          },
        },
      ],
      ...more,
    }).map(({ entry, reason, tone }) => [key(entry), reason, tone]);
  const label = "Findings not handled";
  assert.deepEqual(items({}, "nothing"), [["Task:42", label, "waiting"]]);
  assert.deepEqual(items({}, "done"), []);
  // Without a task in the list, the pull request says it, with what else it needs.
  const alone = { tasks: [], prs: [{ ...tools, review: "changes" as const }] };
  assert.deepEqual(items(alone, "nothing"), [
    ["example/tools#7", `${label} · Changes requested`, "waiting"],
  ]);
  const stuck = {
    prs: [{ ...tools, review: "pending" as const, conflicts: true }],
    fixes: [{ url: tools.url, state: "remain" as const }],
  };
  assert.deepEqual(items(stuck, "nothing"), [
    ["Task:42", `Conflicts remain · ${label}`, "waiting"],
  ]);
});

test("A task says that an agent fixes the findings, or left them", () => {
  const note = (state: "working" | "nothing") => {
    const counts = { resolved: 0, answered: 0, unanswered: 1 };
    const all: Snapshot = {
      ...data,
      agents: [],
      prs: [tools],
      findings: [
        {
          url: tools.url,
          open: [1],
          requestId: crypto.randomUUID(),
          sent:
            state === "working"
              ? { state, agentId: "author" }
              : { state, agentId: "author", ...counts },
        },
      ],
    };
    const found = taskNote(task("42"), all, busyTasks(all));
    return [found?.text, found?.tone];
  };
  assert.deepEqual(note("working"), ["Fixing the findings", "running"]);
  assert.deepEqual(note("nothing"), ["Findings not handled", "waiting"]);
});

test("A workflow needs attention once, and its agents again only for later work", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const at = "2026-01-01T12:00:00.000Z";
  const view = (state: RunState, updatedAt = at): Snapshot => ({
    ...{ prs: [], issues: [], errors: {}, tasks: [task("42")] },
    agents: [{ ...agent, status: "failed", taskId: "42", updatedAt }],
    assignments: [
      {
        ...{ requestId: id, projectId: id, agentId: agent.id, taskId: "42" },
        ...{ profile: "auto", orchestrator: "paseo", provider: "codex" },
        ...{ createdAt: at, status: "started" },
      },
    ],
    workflows: {
      saved: [],
      runs: [
        {
          ...{ id, projectId: id, taskId: "42", title: "Task 42", state },
          ...{ createdAt: at, steps: [{ id: "code", requestId: id }] },
        },
      ],
    },
  });
  const keys = (data: Snapshot) => queue(data).map(({ entry }) => key(entry));
  const dismissed = (data: Snapshot): Snapshot => ({
    ...data,
    workflows: withWorkflow(data.workflows, { type: "dismiss", id }),
  });
  const later = "2026-01-01T13:00:00.000Z";
  const run = "Workflow:" + id;
  for (const state of [
    { kind: "stopped", step: "code", reason: "It failed.", at },
    { kind: "ready", at },
  ] as const) {
    assert.deepEqual(keys(view(state)), [run]);
    assert.deepEqual(keys(dismissed(view(state))), []);
    assert.deepEqual(keys(dismissed(view(state, later))), ["Agent:agent"]);
  }
  // While it goes on, only an agent that asks for something is listed, and nobody
  // is told to start the task.
  const waiting = view({ kind: "waiting", step: "review" });
  assert.deepEqual(keys(waiting), ["Agent:agent"]);
  assert.ok(busyTasks({ ...waiting, agents: [] }).has("42"));
});

test("An older security problem needs the owner, although a workflow speaks for its agents", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const at = "2026-01-01T12:00:00.000Z";
  const reviews = ["guardian", "reader"].map((agentId, i) => ({
    ...{ requestId: id.slice(0, -1) + (i + 2), projectId: id, taskId: "42" },
    ...{ agentId, orchestrator: "paseo" as const, provider: "claude" as const },
    profile: i ? ("reviewer" as const) : ("security-reviewer" as const),
    ...{ createdAt: at, status: "started" as const },
  }));
  const run: ShownRun = {
    ...{ id, projectId: id, taskId: "42", title: "Task 42", createdAt: at },
    steps: reviews.map(({ requestId }) => ({
      ...{ id: "review", requestId, review: "done", endedAt: at },
    })),
    state: { kind: "ready", at },
  };
  const agents = reviews.map(({ agentId }): Agent => ({
    ...{ ...agent, id: agentId, taskId: "42", updatedAt: at },
    ...{ status: "done", unread: true },
    progress: { kind: agentId === "guardian" ? "needs-you" : "unread" },
  }));
  const items = (more: Partial<ShownRun>) =>
    queue({
      ...{ agents, prs: [], issues: [], errors: {}, tasks: [task("42")] },
      assignments: reviews,
      workflows: { saved: [], runs: [{ ...run, ...more }] },
    }).map(({ entry, reason, tone }) => [key(entry), reason, tone]);
  const asked = ["Agent:guardian", "Needs you", "waiting"];
  assert.deepEqual(items({}), [
    asked,
    ["Workflow:" + id, "Ready for you", "passed"],
  ]);
  const merged = { kind: "stopped", step: "review", reason: "", at } as const;
  assert.deepEqual(items({ dismissed: true }), [asked]);
  assert.deepEqual(items({ dismissed: true, state: merged }), [asked]);
});

test("A resumed workflow has no step left to ask about", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const at = "2026-01-01T12:00:00.000Z";
  const stopped = {
    ...{ id, projectId: id, taskId: "42", title: "Task 42", createdAt: at },
    ...{ steps: [], unsure: ["open" as const] },
    state: { kind: "stopped", step: "code", reason: "Restored.", at } as const,
  };
  const after = (type: "resume" | "dismiss") =>
    withWorkflow({ saved: [], runs: [stopped] }, { type, id }).runs[0];
  const resumed = after("resume");
  assert.equal(resumed.state.kind, "waiting");
  assert.equal(resumed.unsure, undefined);
  // Nobody answered about it.
  assert.deepEqual(after("dismiss").unsure, ["open"]);
});

test("A review in Ducky that waits for the owner needs attention once", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const at = "2026-01-01T12:00:00.000Z";
  const counts = { found: 1, fixed: 0, refused: 0, open: 1, secrets: 0 };
  const keys = (more: Partial<ShownRun>) =>
    queue({
      ...{ prs: [], issues: [], errors: {}, tasks: [task("42")] },
      agents: [{ ...agent, status: "failed", taskId: "42" }],
      assignments: [
        {
          ...{ requestId: id, projectId: id, agentId: agent.id, taskId: "42" },
          ...{ profile: "auto", orchestrator: "paseo", provider: "codex" },
          ...{ createdAt: at, status: "started" },
        },
      ],
      workflows: {
        saved: [],
        runs: [
          {
            ...{ id, projectId: id, taskId: "42", title: "Task 42" },
            ...{ createdAt: at, steps: [{ id: "code", requestId: id }] },
            state: {
              ...{ kind: "waiting", step: "fix" },
              ...{ note: "No answer.", you: true },
            },
            ...more,
          },
        ],
      },
    }).map(({ entry }) => key(entry));
  const local = { ...counts, sends: [], unanswered: true as const };
  assert.deepEqual(keys({ local }), ["Workflow:" + id]);
  assert.ok(!keys({ local, dismissed: true }).includes("Workflow:" + id));
  // On GitHub, the agent that did not answer says it.
  assert.deepEqual(keys({}), ["Agent:agent"]);
});

test("Conflicts that a workflow handles need nobody, and the other ones do", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const stuck: PR = {
    ...{ ...tools, mine: true, conflicts: true },
    review: "pending",
  };
  const shown = (
    state: RunState,
    {
      on = true,
      paused = false,
      pull = stuck,
      dismissed = false,
      saved = true,
    } = {},
  ) => {
    const view: Snapshot = {
      ...{ agents: [], issues: [], errors: {}, tasks: [task("42")] },
      prs: [pull],
      plans: { paused, list: [] },
      projects: [{ id: "p", sourceId: "/app" } as DuckyProject],
      workflows: {
        saved: [{ sourceId: "/app", on, openPR: false }],
        runs: [
          {
            ...{ id, projectId: "p", taskId: "42", title: "Task", steps: [] },
            ...{ createdAt: "2026-01-01T00:00:00.000Z", state },
            ...(saved && { pull: { number: pull.number, url: pull.url } }),
            conflicts: { by: "author", requestIds: [] },
            ...(dismissed && { dismissed }),
          },
        ],
      },
    };
    return {
      needs: queue(view).map((i) => i.entry.kind + " " + i.reason),
      note: taskNote(view.tasks[0], view, new Set())!,
    };
  };
  const waiting = { kind: "waiting", step: "conflicts" } as const;
  const { needs, note } = shown(waiting);
  assert.deepEqual(needs, []);
  assert.deepEqual([note.text, note.tone], ["Fixing conflicts", "running"]);
  const ready = { kind: "ready", at: "2026-01-02T00:00:00.000Z" } as const;
  assert.deepEqual(shown(ready).needs, ["Workflow Ready for you"]);
  const left = ["PR Has conflicts"];
  assert.deepEqual(shown(waiting, { on: false }).needs, left);
  assert.deepEqual(shown(waiting, { paused: true }).needs, left);
  assert.deepEqual(shown(ready, { dismissed: true }).needs, left);
  const draft = { ...stuck, draft: true };
  assert.deepEqual(shown(waiting, { pull: draft }).needs, left);
  // Before the workflow keeps the pull request, only its own branch leads to it.
  const opening = { kind: "waiting", step: "open" } as const;
  const own = { ...stuck, branch: "ducky/" + id, isCrossRepository: false };
  const early = (pull: PR) => shown(opening, { pull, saved: false }).needs;
  assert.deepEqual(early(own), []);
  assert.deepEqual(early({ ...own, branch: own.branch + "-2" }), []);
  assert.deepEqual(early({ ...own, branch: own.branch + "-x" }), left);
  assert.deepEqual(early({ ...own, isCrossRepository: true }), left);
  assert.deepEqual(early(stuck), left);
  const stopped = { ...waiting, kind: "stopped", reason: "No." } as const;
  assert.deepEqual(shown(stopped).needs, [
    "Workflow Workflow stopped",
    ...left,
  ]);
});

test("the conversation of a project is no work, and belongs to its project", () => {
  const project = (id: string, workspaceId: string): DuckyProject =>
    withServices({
      ...{ id, workspaceId, workspaceName: "Main", name: id, sourceId: "/app" },
      repository: "example/app",
      tasks: { tracker: "github" },
    });
  const chat: Agent = {
    ...agent,
    status: "waiting",
    updatedAt: "2026-01-01T00:00:00Z",
    workspace: { id: "/app", name: "Main" },
    chat: "b",
  };
  const shown = (agent: Agent): Snapshot => ({
    ...{ agents: [agent], tasks: [], prs: [], issues: [], errors: {} },
    projects: [project("a", "/app"), project("b", "other")],
  });
  assert.deepEqual(queue(shown(chat)), []);
  assert.deepEqual(events(shown(chat)), []);
  assert.equal(projectFor(agentEntry(chat), shown(chat))?.id, "b");
  // The same agent once it is unlinked.
  const plain = { ...chat, chat: undefined };
  assert.equal(queue(shown(plain)).length, 1);
  assert.equal(events(shown(plain)).length, 1);
  assert.equal(projectFor(agentEntry(plain), shown(plain))?.id, "a");
});

test("the conversation of a task needs the owner only for a permission", () => {
  const talk = (status: Agent["status"]): Snapshot => ({
    ...{ ...data, tasks: [], prs: [] },
    agents: [
      { ...agent, status, unread: true, chat: "b", talk: "work" },
      { ...agent, status, unread: true, id: "other", chat: "b" },
    ],
  });
  const needs = (status: Agent["status"]) =>
    queue(talk(status)).map(({ entry, reason }) => [key(entry), reason]);
  for (const status of ["running", "idle", "done", "failed"] as const)
    assert.deepEqual(needs(status), [], status);
  assert.deepEqual(needs("waiting"), [
    ["Agent:agent", "Waits for a permission"],
  ]);
});

test("A design needs attention once, and its designer again only for other work", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const builder = "00000000-0000-4000-8000-000000000002";
  const at = "2026-01-02T12:00:00.000Z";
  const earlier = "2026-01-02T11:00:00.000Z";
  const design = (state: DesignState): ShownDesign => ({
    ...{ id, projectId: id, taskId: "42", title: "Task 42", state },
    ...{ path: "specs/task-42.md", createdAt: earlier },
    designer: { agentId: agent.id, orchestrator: "paseo" },
    builder: { requestId: builder },
  });
  const view = (
    state: DesignState,
    more: Partial<Agent> = {},
    runs: ShownRun[] = [],
  ): Snapshot => ({
    ...{ prs: [], issues: [], errors: {}, tasks: [task("42")] },
    agents: [
      {
        ...agent,
        ...{ status: "done", taskId: "42", updatedAt: earlier },
        ...{ prNumber: undefined, prRepository: undefined },
        ...more,
      },
    ],
    designs: [design(state)],
    workflows: { saved: [], runs },
  });
  const keys = (data: Snapshot) => queue(data).map(({ entry }) => key(entry));
  const noteOf = (data: Snapshot) =>
    taskNote(data.tasks[0], data, busyTasks(data));
  const version = "a".repeat(64);
  const review = { kind: "review", version, words: 9 } as const;
  const missing = { kind: "missing", reason: "There is no file." } as const;
  const entry = ["Design:" + id];

  // The design speaks for the designer, whether it wrote a file or failed.
  assert.deepEqual(keys(view(review)), entry);
  assert.deepEqual(keys(view(missing, { status: "failed" })), entry);
  assert.deepEqual(keys(view({ kind: "working" })), []);
  // A question still needs an answer, and later work is not the design.
  const asks = view({ kind: "working" }, { status: "waiting" });
  assert.deepEqual(keys(asks), ["Agent:agent"]);
  const failed = { status: "failed", updatedAt: earlier } as const;
  const approved = { kind: "approved", at } as const;
  assert.deepEqual(keys(view(approved, failed)), []);
  const later = { ...failed, updatedAt: "2026-01-02T13:00:00.000Z" };
  assert.deepEqual(keys(view(approved, later)), ["Agent:agent"]);

  // An earlier workflow of the task waits behind an open design.
  const stopped: ShownRun = {
    ...{ id: builder, projectId: id, taskId: "42", title: "Task 42" },
    ...{ createdAt: earlier, steps: [{ id: "code", requestId: builder }] },
    state: { kind: "stopped", step: "code", reason: "No.", at: earlier },
  };
  assert.deepEqual(keys(view(review, {}, [stopped])), entry);
  assert.deepEqual(keys(view(approved, {}, [stopped])), [
    "Workflow:" + builder,
  ]);

  // Nobody is told to start a task whose design is open.
  const alone = (state: DesignState) => ({ ...view(state), agents: [] });
  for (const state of [review, missing, { kind: "working" } as const])
    assert.ok(busyTasks(alone(state)).has("42"));
  assert.ok(!busyTasks(alone(approved)).has("42"));

  // Once the owner decided, only a later change of the file is news.
  const notes = [
    [{ kind: "working" }, "Writing the design", "running"],
    [review, "Design to review", "waiting"],
    [missing, "No design", "waiting"],
    [{ ...review, failed: true }, "Design failed", "waiting"],
    [{ ...approved, changed: true }, "Design changed", "waiting"],
  ] as const;
  for (const [state, text, tone] of notes) {
    const note = noteOf(view(state));
    assert.ok(note?.text.includes(text), text);
    assert.equal(note?.tone, tone);
  }
  for (const state of [approved, { kind: "skipped", at } as const])
    assert.ok(!noteOf(view(state))?.text.includes("esign"));

  // While a teammate challenges it, the owner has nothing to decide.
  const challenged = (state: OpinionState, more?: Partial<Agent>) => {
    const by = { agentId: agent.id, orchestrator: "paseo" } as const;
    const data = view(review, more);
    const [shown] = data.designs!;
    const designer = { ...by, agentId: "other" };
    return {
      ...data,
      designs: [{ ...shown, designer, opinion: { id, version, by, state } }],
    };
  };
  const working = challenged({ kind: "working" }, { status: "running" });
  assert.deepEqual(keys(working), []);
  const note = noteOf(working);
  assert.ok(note?.text.includes("Getting a second opinion"));
  assert.equal(note?.tone, "running");
  const asking = challenged({ kind: "working" }, { status: "waiting" });
  assert.deepEqual(keys(asking), ["Agent:agent"]);
  assert.deepEqual(keys(challenged({ kind: "ready" })), entry);
  const gone = { kind: "missing", reason: "It failed." } as const;
  assert.deepEqual(keys(challenged(gone, { status: "failed" })), entry);
});

test("A design belongs to the project it started in", () => {
  const project = (id: string): DuckyProject =>
    withServices({
      ...{ id, workspaceId: "/" + id, workspaceName: "Main", name: id },
      ...{ sourceId: "/" + id, repository: "example/app" },
      tasks: { tracker: "github" },
    });
  const [mine, other] = [
    "00000000-0000-4000-8000-000000000003",
    "00000000-0000-4000-8000-000000000004",
  ];
  const entry = designEntry({
    ...{ id: other, projectId: mine, taskId: "42", title: "Task 42" },
    ...{ path: "specs/task-42.md", createdAt: "2026-01-02T11:00:00.000Z" },
    state: { kind: "working" },
    designer: { orchestrator: "paseo" },
    builder: { requestId: mine },
  });
  const both = { ...data, projects: [project(other), project(mine)] };
  assert.equal(projectFor(entry, both)?.id, mine);
  assert.deepEqual(linked(entry, both), []);
});

test("a plan needs the owner before its approval, and when a step of it does", () => {
  const plan = (
    state: ShownRoadmap["state"],
    ...states: StepState[]
  ): Snapshot => ({
    ...{ agents: [], errors: {}, issues: [], prs: [], tasks: [] },
    roadmaps: [
      {
        ...{ id: "plan", projectId: "p", createdAt: "", version: "one", state },
        steps: states.map((state, i) => ({
          ...{ key: "s" + i, taskId: "4" + i, title: "Task " + i, url: "" },
          ...{ botId: "bot", direction: "", reason: "Now.", after: [] },
          ...{ changes: [], launchId: "l" + i, state },
        })),
      },
    ],
  });
  const needs = (data: Snapshot) =>
    queue(data).map(({ entry, reason }) => [key(entry), reason]);
  const running = { kind: "running", at: "" } as const;
  const held = { kind: "held", reason: "It failed." } as const;
  const waiting = { kind: "waiting" } as const;
  const item = roadmapItem("plan");
  assert.deepEqual(needs(plan({ kind: "proposed" }, waiting)), [
    [item, "Plan to approve"],
  ]);
  const long = plan({ kind: "proposed" }, ...Array(30).fill(waiting));
  assert.equal(
    roadmapNeed(long.roadmaps![0])?.detail,
    "Task 0, Task 1, Task 2, Task 3, Task 4, and 25 more",
  );
  assert.deepEqual(needs(plan(running, waiting)), []);
  assert.deepEqual(needs(plan(running, held)), [[item, "Plan · Needs you"]]);
  // The workflow of the step already says it.
  assert.deepEqual(needs(plan(running, { ...held, told: true })), []);
  assert.deepEqual(needs(plan({ kind: "stopped", at: "" }, held)), []);
  // It keeps its tasks out of what to start next, until each one ends.
  const busy = (data: Snapshot) => [...busyTasks(data)];
  assert.deepEqual(busy(plan(running, { kind: "done" }, waiting)), ["41"]);
  assert.deepEqual(busy(plan({ kind: "proposed" }, waiting)), []);
  const [value] = plan(running, waiting).roadmaps!;
  assert.deepEqual(linked(roadmapEntry(value), plan(running, waiting)), []);
});

const finalId = "00000000-0000-4000-8000-000000000001";
const answeredAt = "2026-01-01T12:00:00.000Z";
const own: PR = {
  ...{ ...tools, mine: true, mergeState: "allowed" as const },
  review: "approved",
};
// A task whose final check has this answer, with the setting of its project.
const checked = (
  answer: Check["answer"],
  { state, ...more }: Partial<ShownRun> = {},
): Snapshot => ({
  ...{ agents: [], issues: [], errors: {} },
  ...{ prs: [own], tasks: [task("42")] },
  workflows: {
    saved: [],
    merging: [{ sourceId: "/one", by: "you", guarded: ["docs/"] }],
    runs: [
      {
        ...{ id: finalId, projectId: finalId, taskId: "42", title: "Task 42" },
        createdAt: answeredAt,
        pull: { number: own.number, url: own.url },
        steps: [{ id: "code" }, { id: "final" }],
        checks: [
          {
            ...{ requestId: finalId, head: "a", base: "main", events: [] },
            ...{ at: answeredAt, answer },
          },
        ],
        state: state ?? { kind: "ready", at: answeredAt },
        ...more,
      },
    ],
  },
});

test("The rules from the reviews need the owner until each one is decided and applied", () => {
  const at = "2026-07-01T10:00:00Z";
  const rule = (answer?: "accepted" | "refused"): Lesson["rules"][number] => ({
    ...{ id: crypto.randomUUID(), type: "remove", answer },
    ...{ text: "Rule", file: "AGENTS.md", reason: "Nobody needs it." },
  });
  const learned = (
    state: Lesson["state"],
    rules: Lesson["rules"] = [],
  ): Snapshot => ({
    ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
    projects: [
      withServices({
        ...{ id: "p", name: "Tools", repository: "example/tools" },
        ...{ workspaceName: "Main", workspaceId: "main", sourceId: "p1" },
        tasks: { tracker: "github" },
      }),
    ],
    lessons: {
      list: [
        {
          ...{ id: "lesson", projectId: "p", createdAt: at },
          ...{ pulls: [], rules, state },
        },
      ],
      weekly: [],
    },
  });
  const proposed = { kind: "proposed", at } as const;
  const reasons = (known: Snapshot) => queue(known).map((q) => q.reason);
  const half = learned(proposed, [rule("accepted"), rule()]);
  assert.deepEqual(reasons(half), ["Rules to decide"]);
  assert.equal(
    lessonNeed(half.lessons!.list[0])?.detail,
    "1 of 2 rules to decide",
  );
  const detailOf = (...rules: ReturnType<typeof rule>[]) =>
    lessonNeed(learned(proposed, rules).lessons!.list[0])?.detail;
  assert.equal(detailOf(rule(), rule()), "2 rules to decide");
  assert.equal(detailOf(rule()), "1 rule to decide");
  const [{ entry }] = queue(half);
  assert.equal(key(entry), lessonItem("p"));
  assert.equal(projectFor(entry, half)?.id, "p");
  assert.deepEqual(
    reasons(learned(proposed, [rule("accepted"), rule("refused")])),
    ["Rules to apply"],
  );
  assert.deepEqual(reasons(learned(proposed, [rule("refused")])), [
    "Rules to close",
  ]);
  const reason = "The agent stopped.";
  assert.deepEqual(reasons(learned({ kind: "stopped", at, reason })), [
    "Learning stopped",
  ]);
  for (const state of [
    { kind: "waiting" },
    { kind: "working" },
    { kind: "empty", at },
    { kind: "applied", at, launch: crypto.randomUUID() },
  ] as const)
    assert.deepEqual(reasons(learned(state)), []);
});

test("The question of a final check is what needs the owner, and nothing says that its pull request is ready", () => {
  const asks = checked({
    ...{ kind: "ask", at: answeredAt },
    ...{ question: "Keep the old name?", reason: "Two texts differ." },
  });
  const labels = (data: Snapshot) =>
    queue(data).map(({ entry, reason }) => [entry.kind, reason]);
  assert.deepEqual(labels(asks), [["Workflow", "Needs you"]]);
  const note = taskNote(task("42"), asks, busyTasks(asks));
  assert.equal(note?.text, "Needs you");
  const merge = checked({ kind: "merge", at: answeredAt, reason: "Done." });
  assert.deepEqual(labels(merge), [["Workflow", "Ready to merge"]]);
  // Once its workflow says nothing any more, the pull request does.
  const dismissed = checked(
    { kind: "merge", at: answeredAt, reason: "Done." },
    { seen: true },
  );
  assert.deepEqual(labels(dismissed), [["PR", "Ready to merge"]]);
});

test("a rule and a review that starts anyway show at once", () => {
  const [sourceId, botId, id, requestId] = ["/app", "bot", "run", "second"];
  const rule = { lines: 5 };
  const none = { saved: [], runs: [] };
  const ruled = withWorkflow(none, { type: "rule", sourceId, botId, rule });
  assert.deepEqual(ruled.rules, [{ sourceId, botId, ...rule }]);
  const always = withWorkflow(ruled, { type: "rule", sourceId, botId });
  assert.deepEqual(always.rules, []);

  const run = (state: RunState): ShownRun => ({
    ...{ id, projectId: "one", taskId: "1", title: "", createdAt: "", state },
    steps: [
      { id: "review", requestId: "first", review: "done" },
      { id: "review", requestId, review: "skipped", reason: "too small" },
    ],
  });
  const after = (state: RunState) => {
    const runs = [run(state)];
    const known = { saved: [], runs };
    return withWorkflow(known, { type: "review", id, requestId }).runs[0];
  };
  const reviewing = { kind: "waiting", step: "review" } as const;
  const { state, steps } = after(reviewing);
  assert.deepEqual(state, reviewing);
  assert.deepEqual(
    steps.map((s) => [s.review, s.reason]),
    [
      ["done", undefined],
      ["waiting", undefined],
    ],
  );
  const late = after({ kind: "ready", at: "" }).state;
  assert.ok(late.kind === "waiting" && late.step === "review");
});

test("The place of the reviews and the answers of the owner about them show at once", () => {
  const [sourceId, id] = ["/app", "run"];
  const place = { sourceId, in: "ducky", summary: true } as const;
  const none = { saved: [], runs: [] };
  const chosen = withWorkflow(none, { type: "place", ...place });
  assert.deepEqual(chosen.places, [place]);
  const github = { ...place, in: "github" } as const;
  const changed = withWorkflow(chosen, { type: "place", ...github });
  assert.deepEqual(changed.places, [github]);

  const counts = { found: 2, fixed: 1, refused: 0, open: 1, secrets: 1 };
  const run: ShownRun = {
    ...{ id, projectId: "one", taskId: "1", title: "", createdAt: "" },
    ...{ steps: [], local: { ...counts, sends: [], unanswered: true } },
    state: { kind: "waiting", step: "fix", note: "No answer.", you: true },
  };
  const after = (request: WorkflowRequest) =>
    withWorkflow({ saved: [], runs: [run] }, request).runs[0];
  const sent = after({ type: "resend", id, send: "send" });
  assert.ok(sent.state.kind === "waiting" && sent.state.step === "fix");
  assert.equal(sent.local?.unanswered, undefined);
  const opened = after({ type: "anyway", id, send: "send" });
  assert.ok(opened.state.kind === "waiting" && opened.state.step === "open");
  assert.deepEqual(
    [opened.local?.anyway, opened.local?.unanswered],
    [true, undefined],
  );
  // Another commit of the pull request says nothing about the answers.
  const accepted = after({ type: "anyway", id, head: "a".repeat(40) });
  assert.deepEqual(accepted.state, opened.state);
  assert.deepEqual(accepted.local, run.local);
  const replaced = after({ type: "replaced", id, finding: "finding" });
  assert.equal(replaced.local?.secrets, 0);
});

test("Who merges and the files that Ducky never merges change apart, each in one project", () => {
  const { workflows } = checked(undefined);
  const lead = withWorkflow(workflows, {
    ...{ type: "merging", sourceId: "/one", by: "lead" },
  });
  const [{ since, ...setting }] = lead.merging!;
  assert.deepEqual(setting, {
    sourceId: "/one",
    by: "lead",
    guarded: ["docs/"],
  });
  assert.ok(since);
  const both = withWorkflow(lead, {
    ...{ type: "guard", sourceId: "/one", guarded: [] },
  });
  assert.deepEqual(both.merging, [
    { sourceId: "/one", by: "lead", since, guarded: [] },
  ]);
  const back = withWorkflow(both, {
    ...{ type: "merging", sourceId: "/one", by: "you" },
  });
  assert.equal(back.merging![0].since, undefined);
  const two = withWorkflow(back, {
    ...{ type: "guard", sourceId: "/two", guarded: ["a/"] },
  });
  assert.deepEqual(
    two.merging!.map((m) => [m.sourceId, m.by, m.guarded]),
    [
      ["/one", "you", []],
      ["/two", "you", ["a/"]],
    ],
  );
  // Both choices of one click.
  const answers = withWorkflow(two, {
    ...{ type: "merging", sourceId: "/one", by: "lead", answering: "lead" },
  });
  assert.deepEqual(answers.answering, [{ sourceId: "/one", by: "lead" }]);
  assert.equal(answers.merging!.find((m) => m.sourceId === "/one")!.by, "lead");
  // A change of the workflow keeps them.
  const workflow = { sourceId: "/one", on: true, openPR: false };
  const saved = withWorkflow(two, { type: "save", workflow });
  assert.deepEqual(saved.merging, two.merging);
});

test("What only the owner can try is in the list after the merge, until it is done", () => {
  const answer = {
    ...{ kind: "merge" as const, at: answeredAt, reason: "Done." },
    toTry: "Open it on your phone.",
  };
  const before = checked(answer);
  const listed = (data: Snapshot) =>
    queue(data).map(({ entry, reason }) => [entry.kind, reason]);
  assert.deepEqual(listed(before), [["Workflow", "Ready to merge"]]);
  const [run] = before.workflows!.runs;
  const merged = {
    ...before,
    prs: [],
    workflows: {
      ...before.workflows!,
      runs: [
        {
          ...run,
          state: {
            ...{ kind: "stopped" as const, step: "final" as const },
            ...{ at: answeredAt, reason: "Ducky merged the pull request." },
          },
          dismissed: true as const,
          checks: run.checks!.map((c) => ({
            ...c,
            events: [
              { kind: "merged" as const, at: answeredAt, by: "ducky" as const },
            ],
          })),
        },
      ],
    },
  };
  assert.deepEqual(listed(merged), [["Workflow", "To try yourself"]]);
  const request = { type: "tried", id: finalId, check: finalId } as const;
  const workflows = withWorkflow(merged.workflows, request);
  assert.deepEqual(listed({ ...merged, workflows }), []);
});

test("After an answer to the final check, the workflow goes on without the owner", () => {
  const { workflows } = checked(
    { kind: "ask", at: answeredAt, reason: "Two texts differ." },
    { seen: true },
  );
  const after = (request: WorkflowRequest) => {
    const [run] = withWorkflow(workflows, request).runs;
    assert.deepEqual(
      [run.state.kind, "step" in run.state && run.state.step, run.seen],
      ["waiting", "final", undefined],
    );
    return run.checks![0].events.at(-1);
  };
  const request = { id: finalId, check: finalId };
  const sent = after({ ...request, type: "reply", text: "Keep it." });
  assert.equal(sent?.kind === "sent" && sent.text, "Keep it.");
  const again = after({ ...request, type: "recheck", text: "Both are fine." });
  assert.equal(again?.kind === "again" && again.text, "Both are fine.");
  assert.equal(after({ ...request, type: "recheck" })?.kind, "again");
});

test("A broken default branch needs the owner until something repairs it, in every project", () => {
  const commit = "a".repeat(40);
  const url = "https://github.com/example/tools/commit/" + commit;
  const since = { commit, at: "2026-07-01T10:00:00Z", title: "Sample", url };
  const broken: Health = {
    ...{ repository: "Example/tools", branch: "main", commit, url },
    readAt: "2026-07-01T11:00:00Z",
    state: { kind: "broken", since, checks: [{ name: "Unit tests" }] },
  };
  const project = (id: string): DuckyProject =>
    withServices({
      ...{ id, name: "Tools", repository: "example/tools", sourceId: "p1" },
      ...{ workspaceName: "Main", workspaceId: "main" },
      tasks: { tracker: "asana", kind: "project", id: "345" },
    });
  const [first, second] = [
    project("5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a11"),
    project("5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a12"),
  ];
  const red: Snapshot = {
    ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
    projects: [first, second],
    health: [broken],
  };
  const [item, ...others] = queue(red);
  assert.deepEqual(others, []);
  assert.deepEqual([item.reason, item.tone], ["Broken", "failed"]);
  assert.equal(item.entry.value.title, "tools · main is broken");
  // Its notification leads to it.
  assert.equal(key(item.entry), healthItem("example/tools"));
  assert.equal(projectFor(item.entry, red)?.id, first.id);

  // The repair started in the other project, which only the overview knows.
  const repairing: Snapshot = {
    ...red,
    agents: [agent],
    assignments: [
      {
        ...{ requestId: "0b8e4f6c-2f0e-4d0a-8a55-1f1d5a3c7e01" },
        ...{ projectId: second.id, orchestrator: "paseo", provider: "codex" },
        ...{ profile: "auto", status: "started", repair: commit },
        ...{ agentId: agent.id, createdAt: "2026-07-01T10:30:00Z" },
      },
    ],
  };
  const here = { ...red, projects: [first] };
  assert.equal(queue(here).length, 1);
  assert.deepEqual(queue(here, repairing), []);
  for (const kind of ["passed", "none", "running"] as const)
    assert.deepEqual(
      queue({ ...red, health: [{ ...broken, state: { kind } }] }),
      [],
    );
});

test("The workflow of a repair has no task, and still needs the owner when it stops", () => {
  const stopped: ShownRun = {
    ...{ id: "0b8e4f6c-2f0e-4d0a-8a55-1f1d5a3c7e01", title: "Fix main" },
    ...{ projectId: "5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a11" },
    ...{ repair: "a".repeat(40), steps: [], createdAt: "2026-07-01T10:30:00Z" },
    state: {
      ...{ kind: "stopped", step: "review", at: "2026-07-01T11:00:00Z" },
      reason: "Sample",
    },
  };
  const view: Snapshot = {
    ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
    workflows: { saved: [], runs: [stopped] },
  };
  assert.deepEqual(
    queue(view).map((i) => key(i.entry)),
    ["Workflow:" + stopped.id],
  );
  assert.equal(busyTasks(view).size, 0);
});

test("The pull request of a workflow stays with its task after the merge", () => {
  const url = "https://github.com/Example/Tools/pull/7";
  const run: ShownRun = {
    ...{ id: "run", projectId: "tools", taskId: "42", title: "Task 42" },
    ...{ createdAt: "2026-01-01T00:00:00Z", steps: [] },
    pull: { number: 7, url },
    state: { kind: "stopped", step: "final", at: "", reason: "Merged." },
  };
  const overview = { ...data, workflows: { saved: [], runs: [run] } };
  // GitHub ignores the case of an address.
  assert.deepEqual(pullUrls("42", data, overview), [tools.url]);
  assert.deepEqual(pullUrls("42", { ...data, prs: [] }, overview), [url]);
  assert.deepEqual(pullUrls("42", { ...data, prs: [] }, data), []);
});

test("A task with a result is not free, and needs attention once when the owner decides", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const at = "2026-01-02T12:00:00.000Z";
  const relations = {
    blockedBy: { tasks: [], unchecked: 0 },
    blocking: { tasks: [], unchecked: 0 },
  };
  const result = { kind: "finished", at, result: "It is a cache." } as const;
  const judged = (until: string): CompletionEvent => ({
    ...{ kind: "judged", at, requestId: id, answer: "keep" },
    ...{ reason: "One week.", until },
  });
  const view = (
    events: CompletionEvent[],
    more: Partial<ShownCompletion> = {},
  ): Snapshot => {
    const completions = [
      {
        ...{ id, projectId: id, taskId: "42", title: "Task 42" },
        ...{ createdAt: at, events, ...more },
      },
    ];
    const assignments: Assignment[] = [
      {
        ...{ requestId: id, projectId: id, taskId: "42", agentId: agent.id },
        ...{ workspaceId: "main", profile: "investigator", createdAt: at },
        ...{ provider: "codex", orchestrator: "paseo", status: "started" },
      },
    ];
    const writer: Agent = {
      ...{ ...agent, status: "done", unread: true, updatedAt: at },
      ...{ prNumber: undefined, prRepository: undefined },
    };
    return {
      ...{ prs: [], issues: [], errors: {}, assignments, completions },
      tasks: [{ ...task("42"), relations }],
      agents: [
        withProgress(writer, {
          followed: endedAgents(completions, assignments).get(writer.id),
        }),
      ],
    };
  };
  const noteOf = (data: Snapshot) =>
    taskNote(data.tasks[0], data, busyTasks(data));
  const asked = { kind: "asked", at, reason: "It is public." } as const;
  for (const [data, label, needsOwner] of [
    [view([result]), "Checking the result", false],
    [view([result, asked]), "Result ready", true],
    [view([result, judged("2999-01-01")]), "Kept open", false],
    [view([result, judged("2020-01-01")]), "Kept open", true],
    [view([], { unread: true }), "Result to read", true],
  ] as const) {
    assert.equal(noteOf(data)?.text, label);
    assert(busyTasks(data).has("42"));
    assert.deepEqual(
      queue(data).map((q) => [key(q.entry), q.reason]),
      needsOwner ? [[resultItem(id), label]] : [],
    );
  }
  // Another workflow that still runs on the task speaks first.
  const other = "00000000-0000-4000-8000-000000000009";
  const busy = view([result], { hold: { note: "It waits.", busy: true } });
  const run: ShownRun = {
    ...{ id: other, projectId: id, taskId: "42", title: "Task 42" },
    ...{ createdAt: at, steps: [] },
    state: { kind: "waiting", step: "code" },
  };
  const beside = { ...busy, workflows: { saved: [], runs: [run] } };
  assert.equal(noteOf(busy)?.text, "Kept open");
  assert.notEqual(noteOf(beside)?.text, "Kept open");
  // Nothing is left to say once it is over.
  const over = view([result, { kind: "completed", at, by: "you" }]);
  assert.deepEqual(queue(over), []);
  assert(!busyTasks(over).has("42"));
});
