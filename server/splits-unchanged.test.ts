import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { seenAt } from "../shared/completions.ts";
import { part, proposal, splitWorld, stateOf } from "./splits.fixture.ts";

const unchanged = { answer: "finished", result: "It is already so." };

const two = proposal(
  part(1),
  part(2, { criteria: [{ text: "Both.", covers: [2, 3] }] }),
);

test("The next part starts after Done, and not on the result", async (t) => {
  const s = await splitWorld(t);
  await s.runs(two);
  // Its agent still works.
  assert.equal((await s.done(1)).status, 409);
  await s.ends(1, unchanged);
  await s.look();
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  const { state } = await s.part(1);
  assert.ok(state.kind === "held", JSON.stringify(state));
  // The card of its result says it already.
  assert.equal(state.told, true);

  for (const _ of [1, 2]) assert.equal((await s.done(1)).status, 200);
  assert.equal((await s.w.read()).completions![0].taskId.slice(0, 5), "work:");
  await s.look();
  assert.deepEqual(s.startedParts(), ["Part 1", "Part 2"]);
  assert.equal(await s.parts(), "1 done, 2 working");
  // A click whose answer was lost.
  assert.equal((await s.done(1)).status, 200);

  // The last one waits for the same click, although nothing comes after it.
  await s.ends(2, unchanged);
  assert.equal(stateOf(await s.shown()), "running");
  assert.equal((await s.done(2)).status, 200);
  await s.look();
  assert.equal(stateOf(await s.shown()), "ending");
  const { completions } = await s.w.read();
  const end = completions!.find((c) => c.taskId === s.task)!;
  const [first] = end.events;
  assert.ok(first.kind === "finished");
  assert.equal(first.result, "2 parts needed no change.");
  assert.notEqual(end.events.at(-1)!.kind, "completed");
});

test("Done does not end a part with a pull request, or after a stop", async (t) => {
  const s = await splitWorld(t);
  await s.runs(two);
  await s.opens(1);
  await s.look();
  const { body, status } = await s.done(1);
  assert.equal(status, 409);
  assert.equal(body.error, "This part is not finished. Refresh the page.");
  s.merge(s.pulls[0]);
  await s.look();
  await s.ends(2, unchanged);
  await s.clicks({ type: "stop" });
  assert.equal((await s.done(2)).status, 409);
  assert.ok(s.works().every((x) => !x.doneAt));
});

test("Nobody but its split changes the text of a part", async (t) => {
  const s = await splitWorld(t);
  await s.runs(two);
  const { taskId } = await s.part(2);
  const [work] = s.works().filter((x) => x.id === taskId);
  const { body, status } = await s.w.post("written", {
    ...{ id: taskId, projectId: work.projectId, title: "Mine", text: "Else." },
  });
  assert.equal(status, 409, JSON.stringify(body));
  assert.match(body.error, /in the split of its task/);
});

test("A part that said it needs no change can still get a pull request", async (t) => {
  const s = await splitWorld(t, { settings: { on: true, review: undefined } });
  await s.runs(two);
  await s.ends(1, unchanged);
  const [value] = (await s.w.read()).completions!;
  await s.ok("completions", {
    ...{ type: "send", id: value.id, at: seenAt(value) },
    text: "The guide misses it.",
  });
  await s.look();
  assert.equal((await s.part(1)).state.kind, "working");
  const pull = await s.opens(1);
  s.w.pass(5);
  await s.look();
  assert.equal((await s.part(1)).pull?.number, pull.number);
  assert.equal((await s.done(1)).status, 409);
  s.merge(pull);
  await s.look();
  assert.equal(await s.parts(), "1 done, 2 working");
});
