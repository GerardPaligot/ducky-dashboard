import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approval,
  change,
  plan,
  question,
  readers,
  refused,
} from "./designs.fixture.ts";
import { lateDecision } from "../shared/later.ts";
import { designEvents } from "../shared/state/designs.ts";
import { keyOf } from "./final.fixture.ts";
import {
  bodies,
  chooseApprover,
  goes,
  minutesTo,
  ownChange,
  sleeps,
  waitingDesign as waiting,
} from "./later.fixture.ts";
import { outsideIn } from "./outside.fixture.ts";
import { lead, uuid } from "./workflows.fixture.ts";

test("The Chief of Staff gets a design after 4 hours without an answer, and not before", async (t) => {
  const s = await waiting(t);
  const { decides, later } = await s.one();
  assert.equal(decides, "you");
  assert.equal(minutesTo(later!.until), 240);
  await goes(s, 18);
  const [body, ...more] = bodies(s);
  assert.match(
    body,
    /^Design to review, 1\d minutes\. The Chief of Staff decides at 13:0\d\.$/,
  );
  assert.deepEqual(more, []);
  await goes(s, 220);
  assert.equal(readers(s).length, 0);
  await goes(s, 4);
  await s.look();
  assert.equal(readers(s).length, 1);
  const read = await s.one();
  assert.equal(read.decides, "lead");
  assert.ok(read.later!.passed);
  // The last reminder has nothing to say.
  assert.deepEqual(bodies(s), []);
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 1);
  assert.equal((await s.one()).byLead, true);
});

test("The owner can approve before the time", async (t) => {
  const s = await waiting(t);
  await goes(s, 60);
  assert.equal((await s.approve()).status, 200);
  assert.equal(s.builds().length, 1);
  await goes(s, 200);
  assert.equal(readers(s).length, 0);
});

test("The owner can still approve while the Chief of Staff reads", async (t) => {
  const s = await waiting(t);
  await goes(s, 242);
  await s.look();
  const key = keyOf(readers(s)[0].prompt);
  const { version } = (await s.ask()).body.design;
  assert.equal((await s.approve()).status, 200);
  assert.equal((await s.ask({ version, ...approval }, key)).status, 401);
  assert.equal(s.builds().length, 1);
  assert.equal((await s.one()).byLead, undefined);
});

test("A new version, a second opinion and a sleep give the owner more time", async (t) => {
  const s = await waiting(t);
  await goes(s, 200);
  s.write(plan("Another way."));
  await s.observe();
  assert.equal(minutesTo((await s.one()).later!.until), 240);
  await goes(s, 60);
  assert.equal(readers(s).length, 0);
  // The computer slept past the end, so the owner gets 15 minutes.
  await sleeps(s, 300);
  assert.equal(readers(s).length, 0);
  assert.equal(minutesTo((await s.one()).later!.until), 15);
  await goes(s, 9);
  // So does a restart.
  await s.restart();
  await s.observe();
  assert.equal(minutesTo((await s.one()).later!.until), 15);
  await goes(s, 14);
  assert.equal(readers(s).length, 0);
  await goes(s, 2);
  await s.look();
  assert.equal(readers(s).length, 1);
});

test("The file changes just before the time ends, and nobody else reads the old version", async (t) => {
  const s = await waiting(t);
  await goes(s, 238);
  s.write(plan("Another way."));
  await goes(s, 4);
  await s.look();
  assert.equal(readers(s).length, 0);
  assert.ok(minutesTo((await s.one()).later!.until) > 235);
});

test("After the changes of the Chief of Staff it goes on, and after those of the owner the time begins again", async (t) => {
  const s = await waiting(t);
  await goes(s, 242);
  await s.look();
  await s.answer(change);
  await s.look();
  assert.match(s.said(0)!, /Chief of Staff .* asks for changes/);
  await s.redraw(plan("Change `app.ts`."));
  assert.equal(readers(s).length, 2);
  await s.answer(question);
  await s.look();
  assert.equal((await s.one()).decides, "you");
  await ownChange(s, 90, "Use the list.");
  const design = await s.one();
  assert.equal(design.later, undefined);
  // What the Chief of Staff decided before keeps its reason, once.
  const reasons = designEvents(design).filter((e) => e.label === lateDecision);
  assert.equal(reasons.length, 1);
  await s.redraw(plan("Use the list."));
  assert.equal(readers(s).length, 2);
  assert.equal((await s.one()).decides, "you");
  assert.ok(minutesTo((await s.one()).later!.until) > 235);
});

test("When the Chief of Staff fails, the owner has a new wait with its own reminders", async (t) => {
  const s = await waiting(t);
  await goes(s, 20);
  assert.equal(bodies(s).length, 1);
  await goes(s, 222);
  await s.look();
  // It ends without an answer.
  s.end(s.agent(readers(s)[0].requestId));
  await s.look();
  const { checks, decides } = await s.one();
  assert.equal(decides, "you");
  assert.match(checks!.at(-1)!.asked!, /gave no answer/);
  assert.equal(minutesTo(checks!.at(-1)!.askedAt), 0);
  assert.deepEqual(bodies(s), []);
  await goes(s, 18);
  assert.match(bodies(s).join(), /^Design to review, 1\d minutes$/);
  await goes(s, 225);
  assert.deepEqual(bodies(s), ["Design to review, 4 hours"]);
  assert.equal(readers(s).length, 1);
  assert.equal(s.builds().length, 0);
});

test("When the Chief of Staff asks an hour later, the reminders begin again", async (t) => {
  const s = await waiting(t);
  await goes(s, 242);
  await s.look();
  await goes(s, 60);
  bodies(s);
  await s.answer(question);
  await s.look();
  assert.deepEqual(bodies(s), []);
  await goes(s, 18);
  assert.match(bodies(s).join(), /^Design to review, 1\d minutes$/);
  await goes(s, 225);
  assert.deepEqual(bodies(s), ["Design to review, 4 hours"]);
});

test("Without a Chief of Staff or without its workflow, only the owner approves", async (t) => {
  const s = await waiting(t);
  await goes(s, 100);
  assert.ok((await s.one()).later);
  const off = { ...s.workflow, on: false };
  const save = async (workflow: object) =>
    assert.equal(
      (await s.post("workflows", { type: "save", workflow })).status,
      200,
    );
  await save(off);
  await goes(s, 180);
  assert.equal((await s.one()).later, undefined);
  assert.equal(readers(s).length, 0);
  await save(s.workflow);
  await goes(s, 100);
  assert.ok((await s.one()).later);
  assert.equal(
    (await s.post("bots", { type: "delete", id: lead })).status,
    200,
  );
  await goes(s, 180);
  assert.equal((await s.one()).later, undefined);
  assert.equal(readers(s).length, 0);
});

test("What the Chief of Staff left to the owner gets no new time with another choice", async (t) => {
  const s = await waiting(t, "lead");
  await s.answer(question);
  await s.look();
  await chooseApprover(s, "later");
  await goes(s, 250);
  assert.equal((await s.one()).later, undefined);
  assert.equal(readers(s).length, 1);
});

test("No time runs while a teammate gives a second opinion", async (t) => {
  const s = await waiting(t);
  await goes(s, 100);
  const challenger = {
    ...{ ...s.bots[0], id: uuid(8), name: "Bot 8", kind: "challenger" },
    instructions: "Doubt.",
  } as const;
  assert.equal((await s.save(challenger)).status, 200);
  const { workflow: _, ...request } = s.approved({
    profile: "challenger",
    design: { kind: "challenge", version: (await s.detail()).now!.version },
    bot: { id: challenger.id, instructions: challenger.instructions },
  });
  const asked = { type: "challenge", id: s.ids.design, request };
  const { status, body } = await s.send(asked);
  assert.equal(status, 200, JSON.stringify(body));
  await goes(s, 180);
  assert.equal((await s.one()).later, undefined);
  assert.equal(readers(s).length, 0);
  s.end(s.agent(request.requestId));
  await s.look();
  assert.ok(minutesTo((await s.one()).later!.until) > 235);
});

test("A designer whose run failed ends the wait", async (t) => {
  const s = await waiting(t);
  await goes(s, 100);
  s.set(s.agent(s.ids.design), { status: "failed" });
  await goes(s, 200);
  assert.equal((await s.one()).later, undefined);
  assert.equal(readers(s).length, 0);
});

test("Each other choice ends the wait", async (t) => {
  const s = await waiting(t);
  await goes(s, 100);
  await chooseApprover(s, "you");
  await goes(s, 180);
  assert.equal((await s.one()).later, undefined);
  assert.equal(readers(s).length, 0);
  await chooseApprover(s, "later");
  await s.observe();
  assert.ok(minutesTo((await s.one()).later!.until) > 235);
  await chooseApprover(s, "lead");
  await s.look();
  assert.equal(readers(s).length, 1);
  assert.equal((await s.one()).later, undefined);
});

test("A task from outside stays with the owner, and Ducky rarely asks again who wrote it", async (t) => {
  const s = await waiting(t);
  await goes(s, 230);
  const texts = outsideIn(s);
  await goes(s, 20);
  const { reads } = texts;
  for (let n = 0; n < 10; n++) await goes(s, 1);
  assert.equal(texts.reads, reads);
  await goes(s, 260);
  assert.equal((await s.one()).later, undefined);
  assert.equal(readers(s).length, 0);
});

test("One failed read of the author as the time ends gives no new hours", async (t) => {
  const s = await waiting(t);
  await goes(s, 230);
  const texts = outsideIn(s);
  texts.all = Error("private");
  await goes(s, 20);
  assert.equal(readers(s).length, 0);
  texts.all = "inside";
  await goes(s, 1);
  await s.look();
  assert.equal(readers(s).length, 1);
});

test("Nobody can still answer with the key once the time belongs to the owner again", async (t) => {
  const s = await waiting(t);
  await goes(s, 242);
  await s.look();
  const key = keyOf(readers(s)[0].prompt);
  const { version } = (await s.ask()).body.design;
  await chooseApprover(s, "you");
  refused(await s.ask({ version, ...approval }, key), 401, /over/);
});
