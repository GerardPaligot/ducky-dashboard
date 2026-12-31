import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type ProjectCosts } from "../shared/schema/costs.ts";
import { type MergeDays } from "../shared/schema/merge-days.ts";
import { aloneWorld } from "./alone.fixture.ts";
import { counting } from "./costs.fixture.ts";
import { finishedIn, mergesOf } from "./merge-days.ts";
import { type Aftermath } from "./sources/roles.ts";
import { mainAt, taskId, world } from "./workflows.fixture.ts";

const hour = 60;

const daysIn = ({ periods }: ProjectCosts, days: number) => {
  const period = periods.find((p) => p.days === days)!;
  assert.ok(period.mergeDays);
  return { ...period.mergeDays, count: period.merged.count };
};

const mergesIn = ({ days }: MergeDays) => days.flatMap((d) => d.merges);

// A project where the task of pull request 7 is merged. `answer` is what GitHub says of the
// merges.
async function start(t: TestContext) {
  const w = await world(t, { openPR: true });
  const answer: Partial<Aftermath> = {};
  let down = false;
  w.sql("UPDATE resultSince SET at='2026-01-01T00:00:00.000Z'");
  w.services.readAftermath = async (_, from) => {
    if (down) throw Error("private");
    return {
      ...{ merges: [], reverts: [], breaks: [], passed: [], from },
      to: new Date().toISOString(),
      ...answer,
    };
  };
  w.state.listed = true;
  w.state.health = mainAt("a", { kind: "passed" });
  const c = await counting(w);
  const observe = async () => {
    // The merges of a project are read with its page.
    await w.get(`projects/${w.project.id}?now`);
    await w.observe();
    await w.noted();
  };
  await w.reviewing({ unresolved: 0 });
  await observe();
  return {
    ...{ w, answer, c, observe },
    fail: (value: boolean) => {
      down = value;
    },
    // GitHub merges it now, and Ducky notices it after so many minutes.
    async merge(later = 0) {
      const at = new Date().toISOString();
      answer.merges = [{ number: 7, at }];
      w.state.pullState = "MERGED";
      w.pass(later);
      w.state.health = mainAt("b", { kind: "passed" });
      await observe();
      // Ducky read GitHub just before, so it waits.
      w.pass(10);
      await observe();
      return at;
    },
    tell: (item: object, cause?: number) =>
      w.post("results", {
        ...{ type: "cause", projectId: w.project.id, item, cause },
      }),
  };
}

test("A merge that Ducky sees the next morning stays on its day", async (t) => {
  const f = await start(t);
  const at = await f.merge(9 * hour);
  const costs = await f.c.project();
  for (const days of [7, 30]) {
    const found = daysIn(costs, days);
    assert.deepEqual([found.merged, found.count], [1, 1]);
    assert.equal(found.days.length, days + 1);
    assert.deepEqual(mergesIn(found), [
      { taskId, at, pull: 7, counted: true, reasons: [] },
    ]);
    assert.equal(found.atLeast, undefined);
  }
  assert.deepEqual(
    costs.periods.filter((p) => p.mergeDays).map((p) => p.days),
    [7, 30],
  );
});

test("The same number in another project says nothing about this one", async (t) => {
  const f = await start(t);
  const at = await f.merge();
  const { w } = f;
  const other = await w.addProject();
  await w.restart(() => {
    // Only the launches say which task has this pull request.
    w.sql("DELETE FROM costPulls");
    // The oldest run is the last one that is read.
    w.sql(
      `INSERT INTO workflowRuns(rowid, id, record) SELECT -1, ?1, json_set(record, '$.id', ?1, '$.projectId', ?2, '$.taskId', ?3) FROM workflowRuns`,
      ...[crypto.randomUUID(), other.id, "example/other#1"],
    );
  });
  const [merge] = mergesIn(daysIn(await f.c.project(), 7));
  assert.deepEqual([merge.taskId, merge.pull, merge.at], [taskId, 7, at]);
});

test("A merge from before the first read keeps its own problem", async (t) => {
  const f = await start(t);
  const early = new Date(Date.now() - 40 * 24 * hour * 60_000).toISOString();
  f.w.sql(
    "INSERT INTO costPulls VALUES (?,?)",
    ...["https://github.com/example/app/pull/5", taskId],
  );
  f.answer.reverts = [{ number: 5, at: early, commit: "c".repeat(40) }];
  const at = await f.merge();
  const found = daysIn(await f.c.project(), 30);
  assert.deepEqual(mergesIn(found), [
    { taskId, at, pull: 7, counted: true, reasons: [] },
  ]);
  assert.equal(found.problems, 0);
});

test("The chart and Merged tasks agree at the edge of a period", async (t) => {
  const f = await start(t);
  await f.merge(9 * hour);
  // Ducky noticed it less than 7 days ago, but it was merged before.
  f.w.pass(7 * 24 * hour - 60);
  const costs = await f.c.project();
  const week = daysIn(costs, 7);
  assert.deepEqual([week.merged, week.count], [0, 0]);
  const month = daysIn(costs, 30);
  assert.deepEqual([month.merged, month.count], [1, 1]);
});

test("Without the time of GitHub, a merge counts when Ducky saw it", async (t) => {
  const f = await start(t);
  f.fail(true);
  await f.merge();
  const found = daysIn(await f.c.project(), 30);
  assert.deepEqual(
    [found.merged, found.count, found.atLeast, mergesIn(found)[0].pull],
    [1, 1, true, 7],
  );
});

test("Every source of a problem gives its reason, and Caused by adds and removes one", async (t) => {
  const f = await start(t);
  const at = new Date().toISOString();
  Object.assign(f.answer, {
    reverts: [{ number: 7, at, pull: 9 }],
    breaks: [{ number: 7, at, commit: "b".repeat(40) }],
  });
  await f.merge();
  const kinds = async () =>
    mergesIn(daysIn(await f.c.project(), 7))[0].reasons.map((r) => r.kind);
  assert.deepEqual(await kinds(), ["reverted", "broke"]);
  const item = { pull: 12 };
  assert.equal((await f.tell(item, 7)).status, 200);
  assert.deepEqual(await kinds(), ["reverted", "broke", "caused"]);
  assert.equal(daysIn(await f.c.project(), 7).problems, 1);
  await f.tell(item);
  assert.deepEqual(await kinds(), ["reverted", "broke"]);
});

test("A silent GitHub says at least, and keeps the last marks", async (t) => {
  const f = await start(t);
  f.answer.reverts = [{ number: 7, at: new Date().toISOString(), pull: 9 }];
  await f.merge();
  assert.equal(daysIn(await f.c.project(), 7).atLeast, undefined);
  f.fail(true);
  f.w.state.health = mainAt("c", { kind: "passed" });
  f.w.pass(10);
  await f.observe();
  const found = daysIn(await f.c.project(), 7);
  assert.deepEqual([found.atLeast, found.problems], [true, 1]);
});

test("A project without a code service counts its finished works", async (t) => {
  const w = await aloneWorld(t);
  const c = await counting(w);
  const works: string[] = [];
  for (const title of ["First", "Second", "Third"]) {
    const task = await w.start(title);
    works.push(task.id);
    if (title === "Third") break;
    const run = await task.task();
    const { status } = await w.post("workflows", { type: "done", id: run.id });
    assert.equal(status, 200);
    w.pass(1);
  }
  const [first, second] = works;
  const { body, status } = await w.post("results", {
    ...{ type: "cause-work", projectId: w.project.id },
    ...{ item: { taskId: second }, cause: first },
  });
  assert.equal(status, 200, JSON.stringify(body));
  const costs = await c.project();
  for (const days of [7, 30]) {
    const found = daysIn(costs, days);
    // It has no merge, so this number does not change.
    assert.deepEqual([found.merged, found.problems, found.count], [2, 1, 0]);
    assert.equal(found.atLeast, undefined);
    assert.deepEqual(
      mergesIn(found).map((m) => [m.taskId, m.reasons]),
      [
        [first, [{ kind: "caused", item: { taskId: second } }]],
        [second, []],
      ],
    );
  }
});

const at = (day: number) => new Date(Date.UTC(2026, 5, day, 12)).toISOString();

test("A work is finished at its last end, and only in its own project", () => {
  const run = (projectId: string, taskId: string, day: number) => ({
    ...{ projectId, taskId, local: { done: { at: at(day) } } },
  });
  const work = (projectId: string, id: string, day?: number) => ({
    ...{ projectId, id, doneAt: day && at(day) },
  });
  const stores = {
    workflows: {
      inDucky: () => [
        ...[run("mine", "a", 5), run("mine", "a", 3)],
        ...[run("other", "b", 4), { projectId: "mine", taskId: "c" }],
      ],
    },
    written: {
      list: () => [
        ...[work("mine", "a", 4), work("mine", "d", 6)],
        ...[work("mine", "e"), work("other", "f", 6)],
      ],
    },
  } as unknown as Parameters<typeof finishedIn>[0];
  assert.deepEqual(
    [...finishedIn(stores, "mine")],
    [
      ["a", at(5)],
      ["d", at(6)],
    ],
  );
});

test("A task is merged with its last pull request, and one elsewhere does not count", () => {
  const stores = {
    aftermath: {
      landed: () => new Map([7, 8, 9].map((n) => [n, at(n)])),
      problems: () => new Map([[9, [{ kind: "reverted", pull: 10 }]]]),
      state: () => undefined,
    },
    costs: {
      links: () => [
        { taskId, url: "https://github.com/example/app/pull/8" },
        { taskId, url: "https://github.com/example/other/pull/9" },
      ],
    },
    results: { causes: () => [], since: at(1) },
  } as unknown as Parameters<typeof mergesOf>[0];
  const project = { id: "p", repository: "Example/App", sourceId: "/app" };
  const noticed = { taskId, at: at(12) };
  const merges = mergesOf(
    stores,
    project as Parameters<typeof mergesOf>[1],
    [noticed],
    new Map([[7, new Set([taskId])]]),
  );
  assert.equal(merges.timeOf(noticed), at(8));
  assert.deepEqual(mergesIn(merges.days(30, Date.parse(at(20)))), [
    { taskId, at: at(8), pull: 8, counted: true, reasons: [] },
  ]);
});
