import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { projectHash } from "../../shared/page-address.ts";

const page = { hash: "" };
Object.assign(globalThis, { location: page });
const { projectRoute, taskHash, worktreeHash, worktreeRoute } =
  await import("./navigation.ts");

const routeOf = (hash: string) => {
  page.hash = hash;
  return projectRoute();
};
const nothing = {
  ...{ projectId: undefined, taskId: undefined, line: undefined },
  tab: "overview",
};

test("the address of a project gives its tab and the task over it", () => {
  const issue = "example/tools#12";
  for (const [hash, tab, taskId] of [
    ["#projects/one", "overview"],
    ["#projects/one/tasks", "tasks"],
    ["#projects/one/board", "board"],
    ["#projects/one/tasks/12", "overview", "12"],
    ["#projects/one/tasks/tasks/12", "tasks", "12"],
    ["#projects/one/results/tasks/example%2Ftools%2312", "results", issue],
  ] as const) {
    assert.deepEqual(
      routeOf(hash),
      { projectId: "one", taskId, line: undefined, tab },
      hash,
    );
    assert.equal(projectHash("one", { tab, taskId }), hash);
  }
});

test("the links from before the tabs had an address still work", () => {
  assert.equal(routeOf("#projects/one/workflow").tab, "workflow");
  assert.equal(routeOf("#projects/one/tasks/12").taskId, "12");
});

test("the link of a tab that is gone opens the overview of its project", () => {
  const overview = { ...nothing, projectId: "one" };
  assert.deepEqual(routeOf("#projects/one/crashes"), overview);
  assert.deepEqual(routeOf("#projects/one/crashes/tasks/12/costs"), {
    ...{ ...overview, taskId: "12", line: "costs" },
  });
  // A project can have this name.
  assert.equal(routeOf("#projects/crashes").projectId, "crashes");
});

test("the address of a task can name one of its lines", () => {
  for (const [hash, tab, taskId, line] of [
    ["#projects/one/tasks/12/decisions", "overview", "12", "decisions"],
    ["#projects/one/tasks/tasks/12/costs", "tasks", "12", "costs"],
    [
      ...([
        "#projects/one/tasks/example%2Ftools%2312/agents",
        "overview",
      ] as const),
      ...(["example/tools#12", "agents"] as const),
    ],
  ] as const) {
    assert.deepEqual(routeOf(hash), { projectId: "one", tab, taskId, line });
    assert.equal(projectHash("one", { tab, taskId, line }), hash);
  }
  page.hash = "#projects/one/results/tasks/3/costs";
  assert.equal(
    taskHash("one", "12", "decisions"),
    "#projects/one/results/tasks/12/decisions",
  );
  // The task on screen does not give its line to the next one.
  assert.equal(taskHash("one", "12"), "#projects/one/results/tasks/12");
});

test("a line that Ducky does not know still opens the task", () => {
  for (const hash of [
    "#projects/one/tasks/12/other",
    "#projects/one/tasks/12/",
  ])
    assert.deepEqual(
      routeOf(hash),
      { projectId: "one", taskId: "12", line: undefined, tab: "overview" },
      hash,
    );
  // A line needs a task.
  assert.equal(projectHash("one", { line: "costs" }), "#projects/one");
});

test("another address is not one of a project", () => {
  for (const hash of [
    ...["", "#projects", "#projects/one/other", "#projects/one/tasks/"],
    ...["#projects/one/other/tasks/12", "#projects/one/tasks/not%20one"],
    ...["#projects/one/tasks/%", "#worktrees/task/12"],
  ])
    assert.deepEqual({ ...nothing, ...routeOf(hash) }, nothing, hash);
});

test("a task opens over the tab on screen only in the same project", () => {
  page.hash = "#projects/one/results/tasks/3";
  assert.equal(taskHash("one", "12"), "#projects/one/results/tasks/12");
  assert.equal(taskHash("two", "12"), "#projects/two/tasks/12");
});

test("the tab Code can have only the worktrees of a task or a pull request", () => {
  const all = { ...nothing, projectId: "one", tab: "code" };
  const pull = "https://github.com/example/tools/pull/7";
  for (const [hash, place] of [
    ["#projects/one/code/worktrees/task/12", { taskId: "12" }],
    ["#projects/one/code/worktrees/pull/example/tools/7", { pull }],
  ] as const) {
    assert.deepEqual(routeOf(hash), all, hash);
    assert.deepEqual(worktreeRoute(), place, hash);
    assert.equal(worktreeHash({ projectId: "one", ...place }), hash);
  }
  assert.equal(worktreeHash({ projectId: "one" }), "#projects/one/code");
  // Without a number, it has all of them.
  assert.deepEqual(routeOf("#projects/one/code/worktrees/pull/example"), all);
  assert.deepEqual(worktreeRoute(), {});
  // Only this tab has them.
  assert.equal(
    routeOf("#projects/one/team/worktrees/task/12").projectId,
    undefined,
  );
  assert.deepEqual(worktreeRoute(), {});
});

test("the page Worktrees keeps its addresses", () => {
  page.hash = "#worktrees/task/12";
  assert.deepEqual(worktreeRoute(), { taskId: "12" });
  assert.equal(worktreeHash({ taskId: "12" }), page.hash);
  assert.equal(worktreeHash({}), "#worktrees");
  // No service has such a repository, so it has all of them.
  page.hash = "#worktrees/pull/a:b/c/1";
  assert.deepEqual(worktreeRoute(), {});
});
