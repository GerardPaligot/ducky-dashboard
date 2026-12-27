import "../../testing/setup.ts";
import { after, leadWorld, step, type LeadWorld } from "../roadmaps.fixture.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { backUp, restore } from "./backups.ts";

const copy = "copy.sqlite";

const goBack = (l: LeadWorld, before = () => {}) =>
  l.w.restart(() => {
    before();
    restore(l.w.dbPath, copy);
  });

const save = (l: LeadWorld) => backUp(l.w.dbPath, copy);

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
    "INSERT INTO projects VALUES (?,?,?,?,?,?,?)",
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
