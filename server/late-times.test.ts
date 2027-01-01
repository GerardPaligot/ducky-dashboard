import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { answer, checking, question } from "./final.fixture.ts";
import { asked, last, prompts } from "./late.fixture.ts";
import { goes, minutesTo, sleeps } from "./later.fixture.ts";
import { outsideIn } from "./outside.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import { setAnswerer } from "./unblock.fixture.ts";
import { type World } from "./workflows.fixture.ts";

// The time that the owner has to answer a question about finished work.

test("What the owner answers in the last minutes counts", async (t) => {
  const w = await asked(t);
  await goes(w, 236);
  const { status } = await w.post("workflows", {
    ...{ type: "reply", id: (await w.run()).id, text: "Drop the old rows." },
    check: (await last(w)).requestId,
  });
  assert.equal(status, 200);
  await goes(w, 20);
  assert.equal(w.state.sent.length, 1);
  assert.match(prompts(w)[0], /The owner says:\n> Drop the old rows\./);
  assert.notEqual((await w.run()).byYou, true);
});

test("A sleep over the end gives the owner 15 minutes", async (t) => {
  const w = await asked(t);
  await sleeps(w, 600);
  assert.equal(minutesTo((await last(w)).later!.until), 15);
  await goes(w, 13);
  assert.deepEqual(prompts(w), []);
  await goes(w, 4);
  assert.equal(w.state.sent.length, 1);
});

test("A question from before the update gets its 4 hours", async (t) => {
  const w = await asked(t, question, "you");
  await goes(w, 300);
  assert.equal((await last(w)).later, undefined);
  await setAnswerer(w, "later");
  await w.observe();
  assert.equal(minutesTo((await last(w)).later!.until), 240);
  assert.deepEqual(prompts(w), []);
});

for (const [name, change] of [
  ["the choice changes", (w: World) => setAnswerer(w, "you")],
  ["somebody else wrote the task", async (w: World) => void outsideIn(w)],
] as const)
  test(`Nothing goes out once ${name}`, async (t) => {
    const w = await asked(t);
    await goes(w, 100);
    await change(w);
    await goes(w, 200);
    assert.deepEqual(prompts(w), []);
    assert.equal((await last(w)).later, undefined);
  });

test("The time does not begin for a task from outside", async (t) => {
  const w = await checking(t);
  outsideIn(w);
  await setAnswerer(w, "later");
  await answer(w, question);
  await goes(w, 20);
  assert.equal((await last(w)).later, undefined);
});

test("Ducky rarely asks again who wrote the task of a question", async (t) => {
  const w = await checking(t);
  await setAnswerer(w, "later");
  const texts = outsideIn(w);
  await answer(w, question);
  for (let n = 0; n < 3; n++) await goes(w, 1);
  const { reads } = texts;
  assert.ok(reads > 0);
  for (let n = 0; n < 10; n++) await goes(w, 1);
  assert.equal(texts.reads, reads);
  // It can change, so an answer does not count forever.
  await goes(w, 65);
  assert.ok(texts.reads > reads);
});

for (const by of ["later", "lead"] as const)
  test(`After a restore with "${by}", nothing goes out without the owner`, async (t) => {
    const w = await asked(t, question, by);
    const copy = "late.sqlite";
    backUp(w.dbPath, copy);
    await w.restart(() => void restore(w.dbPath, copy));
    // A restore gives the choice back to the owner.
    await setAnswerer(w, by);
    await w.post("plans", { type: "pause", paused: false });
    await goes(w, 300);
    assert.deepEqual(prompts(w), []);
    assert.equal((await last(w)).later, undefined);
  });
