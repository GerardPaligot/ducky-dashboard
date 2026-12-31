import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { lateLine } from "../shared/schema/later.ts";
import { plan, question, readers } from "./designs.fixture.ts";
import {
  bodies,
  goes,
  minutesTo,
  ownChange,
  send,
  waitingDesign as waiting,
} from "./later.fixture.ts";
import { outsideIn } from "./outside.fixture.ts";
import { reminders } from "./reminders.fixture.ts";

// The Chief of Staff asked something about the design.
async function asked(t: TestContext, verdict: object = send) {
  const s = await waiting(t, "lead");
  await s.answer(verdict);
  await s.look();
  reminders(s);
  assert.equal((await s.one()).decides, "you");
  return s;
}

test("The advice about a design goes to the designer after 4 hours, as it is and once", async (t) => {
  const s = await asked(t);
  const { checks } = await s.one();
  assert.ok(minutesTo(checks![0].later!.until) > 235);
  // When the owner has to answer, and not when the Chief of Staff got it.
  assert.equal(checks![0].askedAt, undefined);
  await goes(s, 18);
  assert.match(
    bodies(s).join(),
    /^Design to review, 1\d minutes\. Ducky sends the work back at 13:\d\d\.$/,
  );
  await goes(s, 215);
  assert.equal(s.said(0), undefined);
  await goes(s, 9);
  const said = s.said(0)!;
  assert.ok(said.startsWith(lateLine + "\n> Keep the old rows.\n"), said);
  assert.deepEqual(bodies(s), []);
  await s.redraw(plan("Keep the old rows."));
  assert.equal(readers(s).length, 2);
  // The one time of this task is used.
  await s.answer(send);
  await s.look();
  await goes(s, 300);
  assert.equal(s.said(1), undefined);
  assert.equal((await s.one()).checks!.at(-1)!.later, undefined);
  assert.equal((await s.one()).decides, "you");
  assert.equal((await s.approve()).status, 200);
  // Also for an older release, only the owner merges it.
  assert.equal(s.builds()[0].requestId, s.ids.build);
  const run = (await s.read()).workflows!.runs[0];
  assert.equal(run.byYou, true);
});

for (const [name, verdict] of [
  ["money", { ...send, because: "cost" }],
  ["a text that tries to choose", { ...send, because: "injection" }],
  ["an approval", question],
] as const)
  test(`A question about ${name} waits for the owner without an end`, async (t) => {
    const s = await asked(t, verdict);
    await goes(s, 300);
    assert.equal(s.said(0), undefined);
    assert.equal((await s.one()).checks![0].later, undefined);
    assert.equal(s.builds().length, 0);
  });

test("An answer of the owner without a new version keeps the advice away", async (t) => {
  const s = await asked(t);
  await goes(s, 100);
  await ownChange(s, 91, "Leave it as it is.");
  // The designer changes nothing.
  s.rest();
  await s.look();
  await goes(s, 300);
  assert.match(s.said(0)!, /The owner read your design/);
  assert.equal(s.said(1), undefined);
});

test("A question about an older version sends nothing", async (t) => {
  const s = await asked(t);
  await goes(s, 230);
  s.write(plan("Another way."));
  await goes(s, 30);
  assert.equal(s.said(0), undefined);
  assert.equal(readers(s).length, 2);
});

test("The advice about a task from outside waits for the owner", async (t) => {
  const s = await asked(t);
  outsideIn(s);
  await goes(s, 300);
  assert.equal(s.said(0), undefined);
  assert.equal((await s.one()).checks![0].later, undefined);
});

test("The advice goes out once somebody can read who wrote the task", async (t) => {
  const s = await asked(t);
  await goes(s, 230);
  const texts = outsideIn(s);
  texts.all = Error("private");
  await goes(s, 20);
  assert.equal(s.said(0), undefined);
  texts.all = "inside";
  await goes(s, 1);
  assert.ok(s.said(0)!.startsWith(lateLine));
});

test("With the owner first, a question of the Chief of Staff has a time of its own", async (t) => {
  const s = await waiting(t);
  await goes(s, 242);
  await s.look();
  await s.answer(send);
  await s.look();
  await goes(s, 230);
  assert.equal(s.said(0), undefined);
  await goes(s, 15);
  assert.ok(s.said(0)!.startsWith(lateLine));
});
