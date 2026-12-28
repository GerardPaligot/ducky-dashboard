import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const page = { hash: "" };
Object.assign(globalThis, { location: page });
const { projectHash, projectRoute, taskHash } = await import("./navigation.ts");

const routeOf = (hash: string) => {
  page.hash = hash;
  return projectRoute();
};
const nothing = { projectId: undefined, taskId: undefined, tab: "overview" };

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
    assert.deepEqual(routeOf(hash), { projectId: "one", taskId, tab }, hash);
    assert.equal(projectHash("one", { tab, taskId }), hash);
  }
});

test("the links from before the tabs had an address still work", () => {
  assert.equal(routeOf("#projects/one/workflow").tab, "workflow");
  assert.equal(routeOf("#projects/one/tasks/12").taskId, "12");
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
