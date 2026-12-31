import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { splitWorld } from "./splits.fixture.ts";

const day = 24 * 60;

test("Each merge starts the 14 days of the next parts again", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  for (const n of [1, 2]) {
    const pull = await s.opens(n);
    await s.look();
    s.w.pass(10 * day);
    s.merge(pull);
    await s.look();
  }
  // 20 days after the approval.
  assert.equal(await s.parts(), "1 done, 2 done, 3 working");
});

test("Without a merge for 14 days, the part that waits stops until the owner tries it again", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  await s.opens(1);
  await s.look();
  s.w.pass(15 * day);
  await s.look();
  const { launchId, state } = await s.part(2);
  assert.ok(state.kind === "stopped", JSON.stringify(state));
  assert.match(state.reason, /14 days/);
  assert.equal((await s.solve("retry", launchId)).status, 200);
  await s.look();
  const again = await s.part(2);
  assert.equal(again.state.kind, "waiting");
  // Nothing had started, so it keeps its ID.
  assert.equal(again.launchId, launchId);
  s.w.pass(10 * day);
  s.merge(s.pulls[0]);
  await s.look();
  assert.equal(await s.parts().then((p) => p.split(", ")[1]), "2 working");
});
