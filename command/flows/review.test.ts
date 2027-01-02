import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { found, local } from "../../server/local.fixture.ts";
import { flow } from "../flow.fixture.ts";

test("A review finds something, the agent corrects it, and the next review passes", async (t) => {
  const l = await local(t);
  l.state.listed = true;
  const f = await flow(l, "example/app#1");
  await f.after(() => l.writes());
  await f.after(() => l.commits());
  assert.equal(await l.at(), "waiting review");
  await f.after(() => l.reviews([found("The list is empty.")]));
  assert.equal(await l.at(), "waiting fix");

  // The author ends without an answer, so the owner sends the findings again.
  l.end(l.author);
  await f.after(() => l.observe());
  assert.ok((await f.state()).needsYou);
  await f.step("retry", "1");
  assert.ok(!(await f.state()).needsYou);
  await l.observe();
  await f.after(() => l.fixes());

  // Another look at the corrections, and nothing is left.
  await l.observe();
  const { local: work } = await l.task();
  assert.ok(!work!.unanswered);
  const open = await f.after(async () => {
    await l.opens({ mine: true, taskIds: ["example/app#1"] });
    l.state.openPulls = [l.state.pull!];
  });
  assert.deepEqual(open.pulls, [7]);
  assert.ok(open.needsYou);
});
