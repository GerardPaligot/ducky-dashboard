import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { criteria, part, proposal, splitWorld } from "./splits.fixture.ts";

test("A part whose pull request was closed starts once more, with the same text", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const { launchId } = await s.part(1);
  assert.equal((await s.solve("retry", launchId)).status, 409);
  const pull = await s.opens(1);
  await s.look();
  pull.state = "CLOSED";
  await s.look();
  assert.equal(await s.parts(), "1 held, 2 waiting, 3 waiting");

  const old = s.stored().parts[0];
  const both = await Promise.all([
    s.solve("retry", launchId),
    s.solve("retry", launchId),
  ]);
  assert.deepEqual(both.map((b) => b.status).sort(), [200, 409]);
  await s.look();
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  const now = s.stored().parts[0];
  assert.notEqual(now.launch.requestId, launchId);
  assert.equal(now.taskId, old.taskId);
  assert.equal(
    now.launch.prompt,
    old.launch.prompt.replaceAll(launchId, now.launch.requestId),
  );
  assert.equal(s.w.state.started.length, 4);
  // The merge of the second try starts the next part.
  await s.merges(1);
  assert.equal(await s.parts(), "1 done, 2 working, 3 waiting");
});

test("A failed part starts again only when its agent is at rest", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const { launchId } = await s.part(1);
  s.w.end(s.w.agent(launchId), { status: "failed" });
  s.w.pass(5);
  await s.look();
  s.w.set(s.w.agent(launchId), { status: "running" });
  const busy = await s.solve("retry", launchId);
  assert.equal(busy.status, 409);
  assert.match(busy.body.error, /still works/);
  s.w.end(s.w.agent(launchId), { status: "failed" });
  assert.equal((await s.solve("retry", launchId)).status, 200);
  await s.look();
  assert.equal(await s.parts(), "1 working, 2 waiting, 3 waiting");
});

test("A part that is left out lets the next one start, without its text", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const first = await s.part(1);
  // One at work stays.
  assert.equal((await s.solve("leave", first.launchId)).status, 409);
  const pull = await s.opens(1);
  await s.look();
  pull.state = "CLOSED";
  await s.look();
  // One that waits can go too, and a second click changes nothing.
  const { launchId } = await s.part(2);
  for (const _ of [1, 2])
    assert.equal((await s.solve("leave", launchId)).status, 200);
  assert.equal(await s.parts(), "1 held, 2 left, 3 waiting");
  assert.equal((await s.solve("leave", first.launchId)).status, 200);
  await s.look();
  assert.equal(await s.parts(), "1 left, 2 left, 3 working");
  const { parts } = s.stored();
  assert.doesNotMatch(parts[2].launch.prompt, /Part [12]/);
  assert.equal(pull.state, "CLOSED");

  // The task then needs the owner, because nobody did these criteria.
  await s.merges(3);
  const { completions } = await s.w.read();
  const end = completions!.find((c) => c.taskId === s.task)!;
  assert.equal(end.split, true);
  assert.equal((await s.shown()).criteria.length, criteria.length);
});

test("Without any part, the task stays open", async (t) => {
  const s = await splitWorld(t);
  await s.runs(
    proposal(part(1), part(2, { criteria: [{ text: "B", covers: [2, 3] }] })),
  );
  const { launchId } = await s.part(1);
  s.w.end(s.w.agent(launchId), { status: "failed" });
  s.w.pass(5);
  await s.look();
  await s.solve("leave", (await s.part(2)).launchId);
  await s.solve("leave", launchId);
  await s.look();
  const { state } = await s.shown();
  assert.ok(state.kind === "over");
  assert.equal(state.how, "stopped");
  const { completions = [] } = await s.w.read();
  assert.ok(!completions.some((c) => c.taskId === s.task));
});

test("A part whose agent starts at this moment cannot be left out", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  const { state } = s.w;
  let status = 0;
  state.answer = async () => {
    state.answer = undefined;
    ({ status } = await s.solve("leave", (await s.part(1)).launchId));
  };
  await s.clicks({ type: "approve" });
  await s.look();
  assert.equal(status, 409);
  assert.equal(await s.parts(), "1 working, 2 waiting, 3 waiting");
  assert.deepEqual(s.startedParts(), ["Part 1"]);
});
