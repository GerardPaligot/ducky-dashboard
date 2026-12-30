import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { complete, judging } from "./completions.fixture.ts";
import {
  answer,
  ask,
  checking,
  lastState,
  merge,
  question,
  verdictOf,
} from "./final.fixture.ts";
import { confirm, outsideIn, written } from "./outside.fixture.ts";
import { talkPath } from "../shared/talks.ts";
import { keyOf } from "./final.fixture.ts";
import { taskId, type World } from "./workflows.fixture.ts";

const yours = /^asks: Somebody who is not in the project wrote this task/;

// The click of the owner on the page.
const click = (w: World) => {
  const { baseRefName: base, headRefOid: head, url } = w.state.pull!;
  return w.post("merge", { url, head, base, method: "squash" });
};

const looks = async (w: World, count = 3) => {
  for (let i = 0; i < count; i++) {
    w.pass(1);
    await w.observe();
  }
};

test("Ducky merges a task of the project by itself", async (t) => {
  const w = await checking(t);
  outsideIn(w).all = written({ standing: "team" });
  await answer(w, merge);
  await looks(w);
  assert.equal(w.state.merges.length, 1);
});

for (const [name, standing, confirmed] of [
  ["from outside", "stranger", false],
  ["from outside that the owner confirmed", "stranger", true],
  ["of a bot", "bot", false],
  ["of an unknown author", "unknown", false],
] as const)
  test(`The final check answers for a task ${name}, and only the owner merges it`, async (t) => {
    const w = await checking(t);
    outsideIn(w).all = written({ standing });
    if (confirmed) assert.equal((await confirm(w, taskId)).status, 200);
    // The rule about the proofs stays.
    const { proof: _, ...bare } = verdictOf(w, merge) as Record<
      string,
      unknown
    >;
    assert.equal((await ask(w, bare)).status, 400);
    await answer(w, merge);
    await looks(w);
    assert.deepEqual(w.state.merges, []);
    assert.match(await lastState(w), yours);
    const { status, body } = await click(w);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(w.state.merges.length, 1);
  });

test("A pull request that closes an issue from outside is for the owner, also a closed one", async (t) => {
  for (const open of [true, false]) {
    const w = await checking(t);
    const texts = outsideIn(w);
    texts.byId[taskId] = "inside";
    const { readMergeFacts } = w.services;
    w.services.readMergeFacts = async (...asked) => ({
      ...(await readMergeFacts(...asked)),
      closes: [{ id: "example/app#9", title: "Other", open }],
    });
    await answer(w, merge);
    await looks(w);
    assert.deepEqual(w.state.merges, []);
    assert.match(await lastState(w), yours);
    assert.equal((await click(w)).status, 200);
    assert.equal(w.state.merges.length, 1);
    t.mock.timers.reset();
  }
});

test("Ducky waits while nobody can say who wrote the task", async (t) => {
  const w = await checking(t);
  const texts = outsideIn(w);
  texts.all = Error("private");
  await answer(w, merge);
  await looks(w);
  assert.deepEqual(w.state.merges, []);
  assert.match(await lastState(w), /^merge: /);
  texts.all = "inside";
  await looks(w);
  assert.equal(w.state.merges.length, 1);
});

test("“Merge” in a conversation still needs the click on the page", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  outsideIn(w);
  const agent = w.talk();
  const key = keyOf(w.state.talks.at(-1)!.prompt);
  const said = await ask(
    w,
    { once: "one", do: "answer", answer: verdictOf(w, merge) },
    key,
    talkPath,
  );
  assert.equal(said.status, 200, JSON.stringify(said.body));
  w.end(agent);
  await looks(w);
  assert.deepEqual(w.state.merges, []);
  assert.match(await lastState(w), yours);
  assert.equal((await click(w)).status, 200);
  assert.equal(w.state.merges.length, 1);
});

test("Ducky does not complete a task from outside by itself", async (t) => {
  const e = await judging(t);
  const texts = outsideIn(e);
  assert.equal((await confirm(e, taskId)).status, 200);
  await e.judge(complete);
  // Nobody can say it at first.
  const known = texts.all;
  texts.all = Error("private");
  await e.look();
  assert.equal(e.hub.writes.length, 0);
  texts.all = known;
  await looks(e);
  assert.equal(e.hub.writes.length, 0);
  assert.match(await e.says(), /needs you.*so you complete it yourself/);
  const { status, body } = await e.click("complete", {
    comment: "It is done.",
  });
  assert.equal(status, 200, JSON.stringify(body));
  await e.look();
  assert.ok(e.hub.writes.includes("close " + taskId));
});
