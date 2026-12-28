import "../../testing/setup.ts";
import { after, leadWorld, step, type LeadWorld } from "../roadmaps.fixture.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { withoutLeft } from "../../shared/roadmaps.ts";
import { roadmap } from "../../shared/schema/roadmaps.ts";
import { backUp, restore } from "./backups.ts";

const copy = "copy.sqlite";

const goBack = (l: LeadWorld, before = () => {}) =>
  l.w.restart(() => {
    before();
    restore(l.w.dbPath, copy);
  });

const save = (l: LeadWorld) => backUp(l.w.dbPath, copy);

// As a release leaves it that knows no long waits.
const older = (l: LeadWorld) => l.w.sql("PRAGMA user_version = 11");

test("After a restore, a plan goes on as the owner left it, and no step starts twice", async (t) => {
  const l = await leadWorld(t);
  await l.propose([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
  ]);
  // The copy only has the proposal.
  save(l);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  assert.equal(l.started().length, 1);
  await goBack(l);
  await l.look();
  assert.equal(await l.states(), "1 working, 2 waiting, 3 waiting");
  assert.equal(await l.proposed(), undefined);
  // The copy has a step that starts later.
  save(l);
  await l.finish(1);
  assert.equal(l.started().length, 2);
  await goBack(l);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working, 3 waiting");
  assert.equal(l.started().length, 2);
  // The owner stops it after the copy.
  save(l);
  const { id } = (await l.approved())!;
  await l.send({ type: "stop", id });
  await goBack(l);
  await l.finish(2);
  assert.equal((await l.approved())!.state.kind, "stopped");
  assert.equal(l.started().length, 2);
});

test("After a restore, the conversation that leads keeps its key", async (t) => {
  const l = await leadWorld(t);
  save(l);
  await goBack(l);
  assert.equal((await l.ask("GET")).status, 200);
});

test("Without the replaced database, a plan is paused, and a step that started asks the owner", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  save(l);
  await l.finish(1);
  assert.equal(l.started().length, 2);
  await goBack(l, () => rmSync(l.w.dbPath));
  await l.look();
  const { plans } = await l.w.read();
  assert.equal(plans!.paused, true);
  assert.match(plans!.reason!, /restored from a copy/);
  assert.equal(l.started().length, 2);
  await l.ok("plans", { type: "pause", paused: false });
  await l.look();
  assert.equal(l.started().length, 2);
  const { state } = await l.step(2);
  assert.notEqual(state.kind, "waiting", JSON.stringify(state));
});

test("A restore from before its project was added pauses the starts, and keeps the rest", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  save(l);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  const late = "00000000-0000-4000-8000-000000000077";
  w.sql(
    "INSERT INTO projects (id,sourceId,taskSource,workspaceId,name,workspaceName,repository) VALUES (?,?,?,?,?,?,?)",
    ...[late, w.root, "asana:project:9", w.root + "/x"],
    ...["Late", "Main", "example/app"],
  );
  const { launchId } = await l.step(1);
  w.sql(
    "UPDATE assignments SET projectId=?, record=json_set(record, '$.projectId', ?) WHERE requestId=?",
    ...[late, late, launchId],
  );
  w.sql("UPDATE roadmaps SET record=json_set(record, '$.projectId', ?)", late);
  await goBack(l);
  await l.look();
  const { plans, roadmaps } = await w.read();
  assert.deepEqual([plans!.paused, roadmaps], [true, []]);
  assert.equal(l.started().length, 1);
});

// What another release finds in the database.
function stored(l: LeadWorld) {
  const db = new DatabaseSync(l.w.dbPath, { readOnly: true });
  try {
    return {
      format: Number(db.prepare("PRAGMA user_version").get()!.user_version),
      plans: db
        .prepare("SELECT record FROM roadmaps")
        .all()
        .map((row) => roadmap.parse(JSON.parse(String(row.record)))),
    };
  } finally {
    db.close();
  }
}

// The most steps that one step waits for, as an older release reads it.
const longest = (l: LeadWorld) =>
  Math.max(
    ...stored(l)
      .plans.flatMap(({ steps }) => [...steps, ...withoutLeft(steps)])
      .map((s) => s.after.length),
  );

const numbers = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const ends = (from: number, to: number) =>
  after(
    ...numbers(from, to).map((n): [string, "finished"] => [
      "step-" + n,
      "finished",
    ]),
  );

const cannotKeep =
  "This version of Ducky cannot keep all that this step waited for. Check that those steps are done, then try again.";

test("Only a step that waits for more than ten others needs a newer release", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(30);
  await l.ok("limits", { type: "mac", running: "none" });
  older(l);
  const { format } = stored(l);
  // Each of these waits for one other, whichever steps the owner leaves out.
  const chain = numbers(1, 30).map((n) =>
    step(n, { after: n > 1 ? ends(n - 1, n - 1) : [] }),
  );
  assert.equal((await l.propose(chain)).status, 200);
  assert.equal(stored(l).format, format);
  await l.run([
    ...numbers(1, 10).map((n) => step(n)),
    ...numbers(11, 30).map((n) => step(n, { after: ends(1, 10) })),
  ]);
  assert.equal(stored(l).format, format);
  const { status } = await l.propose([
    step(11),
    step(12, { after: ends(1, 11) }),
  ]);
  assert.equal(status, 200);
  assert.equal(stored(l).format, 12);
});

test("After a restore of an older copy, a step with too many waits asks the owner, and the rest goes on", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(15);
  await l.ok("limits", { type: "mac", running: "none" });
  older(l);
  save(l);
  await l.run([
    ...numbers(1, 11).map((n) => step(n)),
    step(12, { after: ends(1, 11) }),
    step(13, { after: after("step-1") }),
    step(14, { after: ends(12, 12) }),
  ]);
  const next = step(15, { after: ends(1, 11) });
  assert.equal((await l.propose([next])).status, 200);
  assert.equal(stored(l).plans.length, 2);
  assert.equal(longest(l), 11);
  await goBack(l);
  assert.ok(stored(l).format < 12);
  assert.equal(longest(l), 10);
  // The lead can send it again.
  assert.equal(await l.proposed(), undefined);
  await l.look();
  assert.deepEqual((await l.step(12)).state, {
    ...{ kind: "stopped", reason: cannotKeep },
  });
  assert.equal((await l.step(14)).state.kind, "waiting");
  for (const n of numbers(1, 11)) await l.finish(n);
  assert.equal((await l.step(12)).state.kind, "stopped");
  assert.equal((await l.step(13)).state.kind, "working");
  assert.equal((await l.step(14)).state.kind, "waiting");
  assert.equal(l.started().length, 12);
  const { id } = (await l.approved())!;
  const { launchId } = await l.step(12);
  assert.equal((await l.send({ type: "retry", id, launchId })).status, 200);
  await l.look();
  assert.equal((await l.step(12)).state.kind, "working");
});

test("After a restore of an older copy, the steps that the owner left out stay out", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(14);
  older(l);
  save(l);
  await l.run([
    ...numbers(1, 11).map((n) => step(n)),
    step(12, { after: ends(1, 6) }),
    step(13, { after: [...ends(7, 11), ...ends(12, 12)] }),
  ]);
  // The older release would accept that step 12 is left out, and could not read the result.
  assert.equal(longest(l), 6);
  assert.equal(stored(l).format, 12);
  l.w.pass(15 * 24 * 60);
  await l.look();
  const { id } = (await l.approved())!;
  for (const [type, n] of [
    ["leave", 12],
    ["retry", 13],
  ] as const) {
    const { launchId } = await l.step(n);
    assert.equal((await l.send({ type, id, launchId })).status, 200);
  }
  const { length } = l.started();
  assert.equal(longest(l), 11);
  await goBack(l);
  assert.equal(longest(l), 10);
  await l.look();
  assert.equal((await l.step(12)).state.kind, "left");
  assert.deepEqual((await l.step(13)).state, {
    ...{ kind: "stopped", reason: cannotKeep },
  });
  assert.equal(l.started().length, length);
});

test("After a restore of an older copy, no step that the owner leaves out makes a wait too long", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(16);
  older(l);
  save(l);
  // Step 14 only gets too many waits once both others are left out.
  await l.run([
    ...numbers(1, 12).map((n) => step(n)),
    step(13, { after: ends(1, 6) }),
    step(14, { after: [...ends(7, 11), ...ends(15, 15)] }),
    step(15, { after: [...ends(12, 13)] }),
    step(16, { after: ends(13, 13) }),
  ]);
  assert.equal(longest(l), 6);
  await goBack(l);
  await l.look();
  assert.deepEqual((await l.step(14)).state, {
    ...{ kind: "stopped", reason: cannotKeep },
  });
  for (const n of [13, 15, 16])
    assert.equal((await l.step(n)).state.kind, "waiting");
  l.w.pass(15 * 24 * 60);
  await l.look();
  const { id } = (await l.approved())!;
  for (const n of [13, 15]) {
    const { launchId } = await l.step(n);
    assert.equal((await l.send({ type: "leave", id, launchId })).status, 200);
    assert.ok(longest(l) <= 10);
  }
  assert.ok(stored(l).format < 12);
});
