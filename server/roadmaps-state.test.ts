import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { after, leadWorld, step } from "./roadmaps.fixture.ts";

test("A step says since when it is in its state, and a new note changes nothing", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  const started = (await l.step(1)).stateAt!;
  assert.ok(started);
  // It never changed, so it waits since the approval.
  assert.equal((await l.step(2)).stateAt, undefined);
  l.w.pass(20);
  await l.ok("plans", { type: "pause", paused: true });
  l.w.set(l.w.agent((await l.step(1)).launchId), { status: "waiting" });
  await l.look();
  assert.equal((await l.step(1)).state.kind, "working");
  assert.equal((await l.step(1)).stateAt, started);
  await l.write(1);
  await l.openPull(1);
  await l.look();
  const { state, stateAt } = await l.step(1);
  assert.equal(state.kind, "ready");
  assert.ok(Date.parse(stateAt!) >= Date.parse(started) + 20 * 60_000);
});

test("The version that the owner approves does not depend on the time of a state", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  const { id, version } = (await l.proposed())!;
  l.w.sql(
    `UPDATE roadmaps SET record=json_set(record,'$.steps[0].stateAt',?)
      WHERE id=?`,
    ...[new Date().toISOString(), id],
  );
  l.w.pass(60);
  await l.look();
  const next = (await l.proposed())!;
  assert.equal(next.version, version);
  assert.equal((await l.approve()).status, 200);
});
