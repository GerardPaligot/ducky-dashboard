import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, checking, merge } from "./final.fixture.ts";
import { followed } from "./look.fixture.ts";

test("Each step starts at the look that follows the end of the one before", async (t) => {
  const { w, code, open, review, fix, checks } = await followed(t);
  await code();
  await w.glances();
  assert.equal(w.state.sent.length, 1);
  await open();
  await w.glances();
  assert.equal(w.state.started.length, 2);
  await review();
  await w.glances();
  assert.equal(w.state.sent.length, 2);
  await fix();
  await w.glances();
  assert.equal(checks(), 1);
  // The same ends are told once.
  await w.glances();
  await w.observe();
  assert.deepEqual(
    [w.state.sent.length, w.state.started.length, checks()],
    [2, 2, 1],
  );
});

test("A report without an end starts nothing, and the end then does", async (t) => {
  const { w, code, open, author, report, ends, works } = await followed(t);
  await code();
  await w.glances();
  await works();
  await open();
  w.set(author, { status: "running" });
  await report(w.state.sent[0].prompt);
  await w.glances();
  assert.equal(w.state.started.length, 1);
  w.pass(1);
  ends(author);
  await w.glances();
  assert.equal(w.state.started.length, 2);
});

test("An end without a report keeps its two minutes", async (t) => {
  const { w, code, open, reviewer, works, ends } = await followed(t);
  await code();
  await w.glances();
  await open();
  await w.glances();
  await works();
  ends(w.agent(reviewer));
  await w.glances();
  assert.equal(await w.at(), "waiting review");
  // Without a proof, the review is read as done after its two minutes, as before.
  w.pass(3);
  await w.glances();
  assert.equal(await w.at(), "waiting final");
});

test("A message that is younger than a minute is checked again after it", async (t) => {
  const { w, code, open, review, author } = await followed(t);
  await code();
  await w.glances();
  await open();
  await w.glances();
  await review();
  await w.glances();
  // The author ends right after the message.
  t.mock.timers.tick(5000);
  w.set(author, { status: "done" });
  await w.glances();
  const before = w.state.calls.inventory;
  w.pass(1);
  await w.glances();
  assert.ok(w.state.calls.inventory > before);
});

test("When every look fails, the check of each minute does the same work", async (t) => {
  const { w, code } = await followed(t);
  await code();
  w.state.down.push("paseo", "orca");
  await w.glances();
  assert.equal(w.state.sent.length, 0);
  w.state.down.length = 0;
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

test("A look and the check of each minute at the same moment send once", async (t) => {
  const { w, code } = await followed(t);
  await code();
  await Promise.all([w.glances(), w.observe(), w.glances()]);
  assert.equal(w.state.sent.length, 1);
});

test("A bot that ended and started again between two looks is seen", async (t) => {
  const { w, code, open, author, ends } = await followed(t);
  await code();
  await w.glances();
  await open();
  w.set(author, { status: "running" });
  w.pass(1);
  ends(author);
  await w.glances();
  assert.equal(w.state.started.length, 2);
});

test("A signal never merges, which only the check of each minute does", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  await w.glances();
  assert.equal(w.state.merges.length, 0);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("The end of a bot starts and sends nothing while its project paused its code", async (t) => {
  const { w, code } = await followed(t);
  const pause = async (paused: boolean) => {
    const { status } = await w.post("projects/pause", {
      ...{ projectId: w.project.id, role: "code", paused },
    });
    assert.equal(status, 200);
  };
  await pause(true);
  await code();
  await w.glances();
  assert.equal(w.state.sent.length, 0);
  await pause(false);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

test("A bot that was stopped starts no next step", async (t) => {
  const { w, code } = await followed(t);
  w.state.completed = false;
  await code();
  await w.glances();
  w.pass(2);
  await w.glances();
  await w.observe();
  assert.equal(w.state.sent.length, 0);
  assert.equal(await w.at(), "stopped code");
});

test("Once the pull request is asked for, nothing looks for the code", async (t) => {
  const { w, code } = await followed(t);
  let looks = 0;
  const read = w.services.readOutcomes;
  w.services.readOutcomes = (...given) => {
    if (given[2] === "fresh") looks++;
    return read.apply(w.services, given);
  };
  await code();
  await w.glances();
  assert.equal(w.state.sent.length, 1);
  looks = 0;
  for (let second = 0; second < 210; second += 5) {
    t.mock.timers.tick(5000);
    await w.glances();
  }
  assert.equal(looks, 0);
});
