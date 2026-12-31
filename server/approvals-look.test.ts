import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { approval, approving, plan, readers } from "./designs.fixture.ts";

test("The answer of the Chief of Staff moves its design on at once", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(approval);
  await s.glances();
  await s.glances();
  assert.equal(s.builds().length, 1);
});

test("The end of the first turn of the conversation brings the design to it at once", async (t) => {
  const s = await approving(t);
  await s.start();
  s.write(plan());
  s.rest();
  await s.glances();
  // The conversation of the Chief of Staff starts for this design, and takes a while.
  const talk = s.agent(s.state.talks.at(-1)!.requestId);
  s.set(talk, { status: "running" });
  const { glance } = s.state.calls;
  await s.glances();
  assert.ok(s.state.calls.glance > glance, "the conversation is not looked at");
  assert.equal(readers(s).length, 0);
  s.end(talk);
  await s.glances();
  assert.equal(readers(s).length, 1);
});
