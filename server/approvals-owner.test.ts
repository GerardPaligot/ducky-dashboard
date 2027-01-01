import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uuid } from "./workflows.fixture.ts";
import { approval, approving, plan, question } from "./designs.fixture.ts";

test("After the changes that the owner asked for, the Chief of Staff reads the new version", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(question);
  await s.look();
  assert.equal((await s.one()).decides, "you");
  const { version } = (await s.detail()).now!;
  const text = "Keep the old rows for a year.";
  const request = { type: "change", id: s.ids.design, requestId: uuid(90) };
  assert.equal((await s.send({ ...request, version, text })).status, 200);
  await s.redraw(plan("Keep the old rows."));
  await s.look();
  const { checks, decides, state } = await s.one();
  assert.equal(state.kind, "review");
  assert.equal(decides, "lead");
  assert.equal(checks!.length, 2);
  assert.notEqual(checks![1].version, version);
  assert.equal(s.builds().length, 0);
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 1);
});
