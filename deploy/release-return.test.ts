import "../testing/setup.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { returnReason } from "../server/storage/starts-return.ts";
import { skip, world } from "./release.fixture.ts";

type World = Awaited<ReturnType<typeof world>>;

// Two plans of one project that run. The second one waits for the first.
const plan = (id: string, step: object) => ({
  ...{ id, projectId: "app", createdAt: "2026-01-01T00:00:00.000Z" },
  ...{ version: "1", state: { kind: "running" } },
  steps: [{ key: "step", after: [], state: { kind: "waiting" }, ...step }],
});

function addPlans(f: World) {
  f.sql("CREATE TABLE roadmaps (id TEXT PRIMARY KEY, record TEXT NOT NULL)");
  const waits = [{ plan: "one", step: "step", until: "merged" }];
  for (const value of [plan("one", {}), plan("two", { afterPlans: waits })])
    f.sql(
      `INSERT INTO roadmaps VALUES ('${value.id}', '${JSON.stringify(value)}')`,
    );
}

const waitsOf = (f: World) =>
  f
    .sql("SELECT record FROM roadmaps ORDER BY rowid")
    .map((row) => JSON.parse(String(row.record)).steps[0].afterPlans?.length);

const isPaused = (f: World) =>
  f.sql("SELECT name FROM sqlite_master WHERE name = 'plansPaused'").length
    ? f.sql("SELECT * FROM plansPaused").length === 1
    : false;

const reasonOf = (f: World) =>
  f.sql("SELECT reason FROM plansPauseReason")[0].reason;

// The release then says that it knows several plans.
const own = "server/storage/starts-return.ts";
const knowsSeveral = (f: World) => {
  mkdirSync(join(f.app, "server/storage"), { recursive: true });
  writeFileSync(join(f.app, own), "");
};

describe("a return to another release", { concurrency: 4, skip }, () => {
  test("A rollback pauses in the current database, and fits it for a release with one plan", async (t) => {
    const f = await world(t);
    await f.release("one");
    knowsSeveral(f);
    await f.release("two");
    addPlans(f);
    f.sql("INSERT INTO note VALUES ('new')");
    const done = await f.run("rollback");
    assert.ok(done.ok, done.text);
    assert.equal(await f.page(), "one");
    assert.ok(isPaused(f));
    assert.equal(reasonOf(f), returnReason);
    assert.deepEqual(waitsOf(f), [undefined, undefined]);
    // It used no copy.
    assert.equal(f.sql("SELECT value FROM note")[0].value, "new");
  });

  test("A rollback to a release that knows several plans keeps their waits", async (t) => {
    const f = await world(t);
    knowsSeveral(f);
    const one = await f.release("one");
    await f.release("two");
    addPlans(f);
    assert.ok(existsSync(join(f.app, "../home/.ducky/releases", one, own)));
    assert.ok((await f.run("rollback")).ok);
    assert.ok(isPaused(f));
    assert.deepEqual(waitsOf(f), [undefined, 1]);
  });

  test("An update that fails pauses, and keeps the waits", async (t) => {
    const f = await world(t);
    await f.release("one");
    addPlans(f);
    f.commit("two", { broken: true });
    assert.equal((await f.run("local")).ok, false);
    assert.equal(await f.page(), "one");
    assert.ok(isPaused(f));
    assert.deepEqual(waitsOf(f), [undefined, 1]);
  });

  test("An update that works, a restart and a restore do not pause", async (t) => {
    const f = await world(t);
    await f.release("one");
    addPlans(f);
    await f.release("two");
    assert.equal(isPaused(f), false);
    const restarted = await f.run("restart");
    assert.ok(restarted.ok, restarted.text);
    assert.equal(isPaused(f), false);
    assert.deepEqual(waitsOf(f), [undefined, 1]);
    // The copy is from before the plans.
    const [copy] = f.copies();
    const restored = await f.run("restore", copy);
    assert.ok(restored.ok, restored.text);
    assert.equal(isPaused(f), false);
  });
});
