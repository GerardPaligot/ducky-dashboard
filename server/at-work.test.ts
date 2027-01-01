import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { folder } from "../testing/folder.ts";
import { newDatabase } from "../testing/database.ts";
import { tasksAtWork, type ListedAgent } from "./at-work.ts";
import { openStores, type Stores } from "./storage/index.ts";

const projectId = "00000000-0000-4000-8000-000000000001";

// Each source gives only what tasksAtWork takes from it.
function store(t: TestContext, path = join(folder("at-work"), "db.sqlite")) {
  const stores = openStores(newDatabase(path));
  t.after(() => stores.close());
  Object.assign(stores.projects, {
    list: () => [
      { id: projectId, sourceId: "/invented", repository: "example/app" },
    ],
  });
  return { stores, path };
}

const agent = (more: Partial<ListedAgent> = {}): ListedAgent => ({
  ...{ id: "a1", status: "idle", updatedAt: "2026-01-01T00:00:00.000Z" },
  ...{ sourceId: "/invented", ...more },
});

const taskIds = (stores: Stores, agents: ListedAgent[] = []) => [
  ...tasksAtWork(stores, agents).taskIds,
];

test("Each reason makes its task at work", (t) => {
  const about = (taskId: string) => ({ projectId, taskId });
  const reasons: [string, keyof Stores, object][] = [
    ["a workflow", "workflows", { open: () => [about("1")] }],
    [
      "a design that waits",
      "designs",
      { latest: () => [{ ...about("1"), build: { requestId: "r" } }] },
    ],
    [
      "a plan that waits",
      "plans",
      { list: () => [{ state: { kind: "waiting" }, request: about("1") }] },
    ],
    [
      "a step of a running plan",
      "roadmaps",
      {
        list: () => [
          {
            state: { kind: "running" },
            steps: [{ state: { kind: "working" }, launch: about("1") }],
          },
        ],
      },
    ],
    ["an open completion", "completions", { open: () => [about("1")] }],
  ];
  for (const [what, name, source] of reasons) {
    const { stores } = store(t);
    Object.assign(stores[name], source);
    assert.deepEqual(taskIds(stores), ["1"], what);
  }
});

test("A step that is over and a stopped plan leave their task", (t) => {
  const { stores } = store(t);
  const step = {
    state: { kind: "done" },
    launch: { projectId, taskId: "1" },
  };
  Object.assign(stores.roadmaps, {
    list: () => [{ state: { kind: "running" }, steps: [step] }],
  });
  Object.assign(stores.plans, {
    list: () => [
      { state: { kind: "failed" }, request: { projectId, taskId: "2" } },
    ],
  });
  assert.deepEqual(taskIds(stores), []);
});

test("An agent starts a task, and it ends once it is over, also after a restart", (t) => {
  const { stores, path } = store(t);
  const running = agent({ status: "running", taskId: "1" });
  assert.deepEqual(taskIds(stores, [running]), ["1"]);
  assert.deepEqual([...tasksAtWork(stores, [running]).projectIds], [projectId]);
  const rests = agent({ taskId: "1" });
  assert.deepEqual(taskIds(stores, [rests]), ["1"]);
  stores.over.add([rests]);
  assert.deepEqual(taskIds(stores, [rests]), []);
  // News of the agent, or an answer that nobody read, brings it back.
  assert.deepEqual(taskIds(stores, [{ ...rests, unread: true }]), ["1"]);
  const later = { ...rests, updatedAt: "2026-01-02T00:00:00.000Z" };
  assert.deepEqual(taskIds(stores, [later]), ["1"]);
  const again = store(t, path);
  assert.deepEqual(taskIds(again.stores, [rests]), []);
});

test("An agent without a task counts by itself and its project", (t) => {
  const { stores } = store(t);
  const found = tasksAtWork(stores, [agent()]);
  assert.deepEqual([...found.agentIds], ["a1"]);
  assert.deepEqual([...found.projectIds], [projectId]);
  assert.equal(found.taskIds.size, 0);
});
