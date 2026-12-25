import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Plan, type PlanState } from "../../shared/schema/plans.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type RunState } from "../../shared/schema/workflows.ts";
import { assignedTaskIds, prAgents, taskIds } from "../../shared/links.ts";
import {
  agentEntry,
  busyTasks,
  events,
  isApproved,
  key,
  label,
  linked,
  notComparable,
  prEntry,
  pullOf,
  stateLabel,
  projectFor,
  queue,
  reusableAgents,
  taskAgents,
  taskCheckout,
  taskEntry,
  taskNote,
  taskState,
  withWorkflow,
} from "./work.ts";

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
  const project: DuckyProject = {
    id: "5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a11",
    name: "Tools",
    repository: "example/tools",
    workspaceName: "Main",
    workspaceId: "main",
    sourceId: "p1",
    tasks: { tracker: "asana", kind: "project", id: "345" },
  };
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
  const project: DuckyProject = {
    id: "p",
    name: "Parent",
    repository: "example/tools",
    sourceId: "tools",
    workspaceId: "w",
    workspaceName: "W",
    tasks: { tracker: "asana", kind: "task", id: "70" },
  };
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
  const issues: DuckyProject = {
    ...base,
    id: "issues",
    workspaceId: "w1",
    tasks: { tracker: "github" },
  };
  const asana: DuckyProject = {
    ...base,
    id: "asana",
    workspaceId: "w2",
    tasks: { tracker: "asana", kind: "project", id: "70" },
  };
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
  const bound = (sourceId: string, id: string): DuckyProject => ({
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
  assert.equal(state(view(search, "other")), "ready");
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

test("Only an agent that is alone in its own worktree can be compared", () => {
  const project = { sourceId: "/work/app" };
  const at = (id: string, path?: string): Agent => ({
    ...agent,
    id,
    workspace: path ? { id: path, name: "W" } : undefined,
  });
  const alone = at("alone", "/work/one");
  const shared = at("shared", "/work/two");
  // It can belong to another project or task.
  const guest = at("guest", "/work/two");
  const main = at("main", "/work/app");
  const lost = at("lost");
  const all = [alone, shared, guest, main, lost];
  assert.equal(notComparable(alone, all, project), undefined);
  assert.match(notComparable(shared, all, project)!, /shares its worktree/);
  assert.match(notComparable(main, all, project)!, /main checkout/);
  assert.match(notComparable(lost, all, project)!, /does not know/);
  assert.equal(notComparable(shared, [shared], project), undefined);
});

test("The agents of a task come from both views, as the overview shows them", () => {
  const { taskId: _, ...bare } = agent;
  const view = (...agents: Agent[]) =>
    ({ agents, assignments: [] }) as unknown as Snapshot;
  const old = { ...bare, status: "running" as const };
  const now = { ...bare, status: "done" as const };
  const own = { ...bare, id: "own", taskId: "42" };
  const gone = { ...bare, id: "gone", taskId: "42" };
  assert.deepEqual(
    taskAgents("42", view({ ...old, taskId: "42" }, gone), view(now, own)),
    [now, own],
  );
  assert.deepEqual(taskAgents("43", view(gone), view(now, own)), []);
});

test("The pull request of an agent comes from its branch, in the project's repository and never from a fork", () => {
  const { prNumber: _, prRepository: __, ...bare } = agent;
  const working = {
    ...bare,
    branch: "topic",
    branchRepository: "Example/Tools",
  };
  const own = { ...tools, isCrossRepository: false };
  const other = { ...checkout, isCrossRepository: false };
  const find = (...prs: PR[]) => pullOf(working, [], prs, "Example/Tools")?.url;
  assert.equal(find(other, own), own.url);
  assert.equal(find(other), undefined);
  assert.equal(find({ ...own, isCrossRepository: true }), undefined);
  // Without its repository, such as on the default branch, a branch links nothing.
  const unknown = { ...working, branchRepository: undefined };
  assert.equal(pullOf(unknown, [], [own], "Example/Tools"), undefined);
  // The branch that Ducky gave to the launch, which the agent may have left.
  const requestId = crypto.randomUUID();
  const launch: Assignment = {
    requestId,
    projectId: crypto.randomUUID(),
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    createdAt: "",
    agentId: bare.id,
    status: "started",
  };
  const branch = "ducky/" + requestId;
  const launched = (value: PR) =>
    pullOf(bare, [launch], [{ ...value, branch }], "Example/Tools")?.url;
  assert.equal(launched(own), own.url);
  assert.equal(launched(other), undefined);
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
  assert.deepEqual(early({ ...own, isCrossRepository: true }), left);
  assert.deepEqual(early(stuck), left);
  const stopped = { ...waiting, kind: "stopped", reason: "No." } as const;
  assert.deepEqual(shown(stopped).needs, [
    "Workflow Workflow stopped",
    ...left,
  ]);
});
