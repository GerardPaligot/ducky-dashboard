import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { approval, approving } from "./designs.fixture.ts";

test("The answer of the Chief of Staff moves its design on at once", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(approval);
  await s.glances();
  await s.glances();
  assert.equal(s.builds().length, 1);
});
