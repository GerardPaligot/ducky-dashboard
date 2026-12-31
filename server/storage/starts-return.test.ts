import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { roadmap } from "../../shared/schema/roadmaps.ts";
import { folder } from "../../testing/folder.ts";
import { leadWorld, step, after } from "../roadmaps.fixture.ts";
import { accepted, recordsOf, several } from "../roadmaps-several.fixture.ts";
import { today } from "../roadmaps-today.fixture.ts";
import { backUp, restore } from "./backups.ts";
import { fitOnePlan, pauseForReturn, returnReason } from "./starts-return.ts";

const pauseOf = async (l: Awaited<ReturnType<typeof leadWorld>>) => {
  const { paused, reason } = (await l.w.read()).plans!;
  return [paused, reason];
};

const resume = (l: Awaited<ReturnType<typeof leadWorld>>) =>
  l.ok("plans", { type: "pause", paused: false });

test("A return pauses a plan that was not saved since the update, and changes no step", async (t) => {
  const l = await leadWorld(t);
  const plan = await today(l);
  await l.w.restart(() => {
    plan.store();
    const before = recordsOf(l.w.dbPath);
    for (const work of [pauseForReturn, fitOnePlan, pauseForReturn, fitOnePlan])
      work(l.w.dbPath);
    assert.deepEqual(recordsOf(l.w.dbPath), before);
  });
  assert.deepEqual(await pauseOf(l), [true, returnReason]);
  await l.look();
  assert.equal(l.started().length, 10);
  await resume(l);
  await l.look();
  assert.ok(l.started().length > 10);
  for (const [, count] of await plan.starts()) assert.equal(count, 1);
});

test("Without a plan that runs, a return does not pause", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  await l.w.restart(() => pauseForReturn(l.w.dbPath));
  assert.equal((await pauseOf(l))[0], false);
  await l.approve();
  await l.look();
  await l.finish(1);
  await l.w.restart(() => pauseForReturn(l.w.dbPath));
  assert.equal((await pauseOf(l))[0], false);
});

test("A pause that is there already keeps its reason", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.ok("plans", { type: "pause", paused: true });
  const before = await pauseOf(l);
  assert.notEqual(before[1], returnReason);
  await l.w.restart(() => pauseForReturn(l.w.dbPath));
  assert.deepEqual(await pauseOf(l), before);
});

test("Both work without the tables, and never create a database", () => {
  const path = join(folder("return"), "projects.sqlite");
  const both = () => {
    pauseForReturn(path);
    fitOnePlan(path);
  };
  both();
  assert.equal(existsSync(path), false);
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE note (value TEXT)");
  both();
  // Only the state counts, because a later release can write what this one cannot read.
  db.exec("CREATE TABLE roadmaps (id TEXT PRIMARY KEY, record TEXT NOT NULL)");
  db.prepare("INSERT INTO roadmaps VALUES ('a', ?)").run(
    JSON.stringify({ state: { kind: "running", more: 1 }, steps: "later" }),
  );
  pauseForReturn(path);
  assert.equal(db.prepare("SELECT * FROM plansPaused").all().length, 1);
  assert.deepEqual(
    { ...db.prepare("SELECT reason FROM plansPauseReason").get() },
    { reason: returnReason },
  );
  db.close();
});

// The fields that the release before several plans does not know.
const newer = /"(afterPlans|lost|dismissed)"/;

test("For a release with one plan for each project, the plans that run come first and lose no wait silently", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Old", [step(4)]);
  await l.finish(4);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [
    step(3, {
      afterPlans: [
        ...(await p.waits("Speed", 1)).afterPlans,
        ...(await p.waits("Speed", 2)).afterPlans,
      ],
    }),
  ]);
  l.addTasks(7);
  await p.propose("Themes", [step(5)]);
  const speed = (await p.step("Speed", 1)).launchId;
  const search = (await p.step("Search", 3)).launchId;
  const started = l.started().length;
  await l.w.restart(() => {
    pauseForReturn(l.w.dbPath);
    fitOnePlan(l.w.dbPath);
    const once = recordsOf(l.w.dbPath);
    fitOnePlan(l.w.dbPath);
    assert.deepEqual(recordsOf(l.w.dbPath), once);
    assert.deepEqual(
      once.map((r) => [r.name, r.state.kind]),
      [
        ...[
          ["Speed", "running"],
          ["Search", "running"],
        ],
        ["Old", "done"],
      ],
    );
    assert.doesNotMatch(JSON.stringify(once), newer);
    for (const record of once) roadmap.parse(record);
    const [waiting] = once[1].steps;
    assert.equal(waiting.state.kind, "stopped");
    assert.match(waiting.state.reason, /cannot keep all that this step waited/);
  });
  // Going forward again starts nothing before the owner says so.
  await l.look();
  assert.deepEqual(await pauseOf(l), [true, returnReason]);
  assert.equal(l.started().length, started);
  await resume(l);
  await l.look();
  assert.equal(await p.states("Speed"), "1 working, 2 waiting");
  assert.equal(await p.states("Search"), "3 stopped");
  assert.ok(!l.started().includes(search));
  assert.equal(l.started().filter((id) => id === speed).length, 1);
  accepted(await p.solve("Search", 3, "retry"));
  await l.look();
  assert.equal(await p.states("Search"), "3 working");
});

test("A step that needs the owner already keeps its reason in front", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3, await p.waits("Speed", 2))]);
  await p.act("Speed", "stop");
  await l.w.restart(() => fitOnePlan(l.w.dbPath));
  const { state } = await p.step("Search", 3);
  assert.ok(state.kind === "stopped" && !state.lost);
  assert.match(
    state.reason,
    /^The plan “Speed” was stopped .* This version of Ducky cannot keep/,
  );
  // The plan that runs is the first one, also when it was approved later.
  assert.deepEqual(
    recordsOf(l.w.dbPath).map((r) => r.state.kind),
    ["running", "stopped"],
  );
});

test("A restore after a return keeps the pause and the plans", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1), step(2, { after: after("step-1") })]);
  backUp(l.w.dbPath, "copy.sqlite");
  await l.approve();
  await l.look();
  await l.w.restart(() => {
    pauseForReturn(l.w.dbPath);
    fitOnePlan(l.w.dbPath);
    restore(l.w.dbPath, "copy.sqlite");
  });
  await l.look();
  assert.deepEqual(await pauseOf(l), [true, returnReason]);
  assert.equal(await l.states(), "1 working, 2 waiting");
  assert.equal(l.started().length, 1);
});
