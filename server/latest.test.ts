import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { createContext } from "./context.ts";
import { createLatest, learnEnds } from "./latest.ts";
import { fakeServices } from "./services.fixture.ts";
import { fixture, serve } from "./worktrees.fixture.ts";

const url = "https://github.com/example/app/pull/7";
const pr: PR = {
  number: 7,
  title: "Topic",
  branch: "topic",
  url,
  ci: "passed",
  review: "approved",
  taskIds: [],
  readAt: 1000,
};
const task: Task = { id: "42", title: "Task", url: "", readAt: 1000 };

test("The details are newer than the list, also after they closed", async (t) => {
  const f = fixture();
  // The tasks at work have the task of an agent.
  f.paseo.agents.push(f.paseoAgent("author", { labels: { asana: "42" } }));
  const s = await serve(t, f);
  const titles = async () => {
    const found: Snapshot[] = [await s.get("snapshot?now"), await s.project()];
    return found.map(({ tasks }) => tasks.find(({ id }) => id === "42")?.title);
  };
  assert.deepEqual(await titles(), ["Task", "Task"]);
  f.state.detail = { title: "Renamed", readAt: Date.now() };
  const detail = await s.get(`projects/${s.projectId}/tasks/42`);
  assert.equal((detail as unknown as { task: Task }).task.title, "Renamed");
  // The lists still give the older state.
  assert.deepEqual(await titles(), ["Renamed", "Renamed"]);
});

test("A silent source keeps its last state and its age", () => {
  const latest = createLatest();
  latest.tasks([{ ...task, title: "Newer", readAt: 2000 }]);
  latest.pulls([{ ...pr, ci: "failed", readAt: 2000 }]);
  const [shown] = latest.tasks([task]);
  assert.deepEqual([shown.title, shown.readAt], ["Newer", 2000]);
  assert.equal(latest.pulls([pr])[0].ci, "failed");
});

test("A pull request that a read found closed leaves every older list", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const latest = createLatest();
  const reads = learnEnds(
    { ...fakeServices, readOpenPR: async () => undefined },
    latest,
  );
  assert.equal(latest.pulls([pr]).length, 1);
  await reads.readOpenPR("example/app", 7);
  assert.deepEqual(latest.pulls([pr]), []);
  // A list that was read after that, with a later change, shows it again.
  t.mock.timers.tick(1000);
  const reopened = {
    ...pr,
    readAt: Date.now(),
    updatedAt: new Date(Date.now()).toISOString(),
  };
  assert.equal(latest.pulls([reopened]).length, 1);
});

test("No time of a service is later than now", () => {
  const latest = createLatest();
  latest.tasks([{ ...task, changedAt: "2999-01-01T00:00:00Z" }]);
  const next = {
    ...task,
    title: "Next",
    readAt: Date.now() + 1,
    changedAt: new Date(Date.now() + 1000).toISOString(),
  };
  assert.equal(latest.tasks([next])[0].title, "Next");
});

test("Ducky's own reads learn the end of a pull request", async (t) => {
  const ducky = createContext({
    ...fakeServices,
    readOpenPR: async () => undefined,
  });
  t.after(() => ducky.close());
  assert.equal(ducky.latest.pulls([pr]).length, 1);
  await ducky.services.readOpenPR("example/app", 7);
  assert.deepEqual(ducky.latest.pulls([pr]), []);
});
