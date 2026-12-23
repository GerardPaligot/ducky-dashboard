import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type Agent,
  type DuckyProject,
  type PR,
  type Snapshot,
  type Task,
} from "../../shared/schema.ts";
import {
  agentEntry,
  assignedTaskIds,
  key,
  label,
  linked,
  prEntry,
  projectFor,
  taskEntry,
  taskIds,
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

test("PR numbers name their repository only when a view holds several", () => {
  assert.equal(label(prEntry(tools), data), "tools #7");
  assert.equal(label(prEntry(tools), { prs: [tools] }), "#7");
  const twin = { ...tools, url: "https://github.com/other/tools/pull/7" };
  assert.equal(
    label(prEntry(tools), { prs: [tools, twin] }),
    "example/tools #7",
  );
});
