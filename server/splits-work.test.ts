import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBranch } from "../shared/launch.ts";
import { linksTask } from "../shared/links.ts";
import { part, proposal, splitWorld, stateOf } from "./splits.fixture.ts";

test("The next part waits while one needs the owner", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const { launchId } = await s.part(1);
  s.w.end(s.w.agent(launchId), { status: "failed" });
  s.w.pass(5);
  await s.look();
  assert.equal(await s.parts(), "1 held, 2 waiting, 3 waiting");
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  const news = (await s.w.read()).activity!;
  assert.equal(news[0].kind, "split-attention");
  assert.equal(news[0].item, "Split:" + (await s.shown()).id);
});

test("An agent that ends without a pull request does not end its part", async (t) => {
  const s = await splitWorld(t);
  // Also the last one, which no other part waits for.
  await s.runs(
    proposal(
      part(1),
      part(2, { criteria: [{ text: "Both.", covers: [2, 3] }] }),
    ),
  );
  await s.merges(1);
  s.w.end(s.w.agent((await s.part(2)).launchId));
  s.w.pass(5);
  await s.look();
  assert.equal(await s.parts(), "1 done, 2 held");
  assert.equal((await s.shown()).state.kind, "running");
});

test("A changed task stops the next part until the owner accepts it", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const task = s.tasks.get(s.task)!;
  task.digest = "second";
  await s.merges(1);
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  const { changed, parts } = await s.shown();
  assert.equal(changed, "second");
  assert.match(JSON.stringify(parts[1].state), /The task changed/);

  // It changes once more while the owner reads it.
  task.digest = "third";
  assert.equal((await s.click({ type: "goOn", digest: "second" })).status, 409);
  // The page shows it at once.
  assert.equal(s.stored().changed, "third");
  await s.look();
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  assert.equal((await s.shown()).changed, "third");
  await s.clicks({ type: "goOn", digest: "third" });
  assert.deepEqual(s.startedParts(), ["Part 1", "Part 2"]);
  assert.equal((await s.shown()).changed, undefined);
});

test("Two parts run at once, and the third waits for both merges", async (t) => {
  const s = await splitWorld(t);
  await s.runs(
    proposal(part(1), part(2, { alongside: "Other files." }), part(3)),
  );
  assert.deepEqual(s.startedParts().sort(), ["Part 1", "Part 2"]);
  await s.merges(2);
  assert.equal(await s.parts(), "1 working, 2 done, 3 waiting");
  await s.merges(1);
  assert.equal(await s.parts(), "1 done, 2 done, 3 working");
});

test("Nothing starts after a stop, and the open pull request stays", async (t) => {
  const s = await splitWorld(t, { settings: { on: true, review: undefined } });
  await s.runs();
  const { launchId } = await s.part(1);
  const pull = await s.opens(1);
  await s.look();
  const { id, version } = await s.shown();
  for (const _ of [1, 2])
    assert.equal((await s.post({ type: "stop", id, version })).status, 200);
  assert.equal(pull.state, "OPEN");
  const run = await s.w.run(launchId);
  assert.ok(run.dismissed);
  s.merge(pull);
  await s.look();
  await s.look();
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  assert.deepEqual(stateOf(await s.shown()), "over stopped");
  // Its task is free again.
  assert.equal((await s.post({ type: "start", launch: s.form() })).status, 200);
});

test("A stop during a start leaves no second agent, and no workflow at work", async (t) => {
  const s = await splitWorld(t, { settings: { on: true, review: undefined } });
  await s.proposes();
  const { id, version } = await s.shown();
  // The owner stops it while the tool answers.
  const { state } = s.w;
  state.answer = async () => {
    state.answer = undefined;
    s.w.pass(1);
    const now = (await s.shown()).version;
    assert.equal(
      (await s.post({ type: "stop", id, version: now })).status,
      200,
    );
    s.w.pass(1);
  };
  await s.post({ type: "approve", id, version });
  for (let i = 0; i < 3; i++) await s.look();
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  assert.equal(await s.parts(), "1 held, 2 waiting, 3 waiting");
  const run = await s.w.run((await s.part(1)).launchId);
  assert.ok(run.dismissed);
  assert.equal(stateOf(await s.shown()), "over stopped");
});

test("A pull request belongs to its sub task, and never to the whole task", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  await s.opens(1);
  await s.look();
  const { launchId, pull, taskId } = await s.part(1);
  assert.equal(pull!.number, 71);
  assert.match(taskId, /^work:/);
  assert.equal(s.works().find((x) => x.id === taskId)!.parent, s.task);
  const { assignments, tasks } = await s.w.read();
  const made = assignments!.find((a) => a.requestId === launchId)!;
  assert.equal(made.taskId, taskId);
  const pr = {
    ...{ number: 71, title: "Change 1", taskIds: [] },
    ...{ url: "https://github.com/example/app/pull/71" },
    branch: launchBranch(launchId),
  };
  const whole = tasks.find((x) => x.id === s.task)!;
  assert.equal(linksTask(pr as never, whole), false);
  // No list shows it as one more task.
  assert.ok(!tasks.some((x) => x.id === taskId));
});

test("A merge that the workflow sees first still counts as the merge of the part", async (t) => {
  const s = await splitWorld(t, { settings: { on: true, review: undefined } });
  await s.runs();
  const { launchId, taskId } = await s.part(1);
  const pull = await s.opens(1);
  await s.look();
  // The split did not save the number before the merge ended the work.
  s.merge(pull);
  const { number, url } = { ...(await s.part(1)).pull! };
  s.w.sql("UPDATE splits SET record=json_remove(record, '$.parts[0].pull')");
  s.w.sql(
    "UPDATE workflowRuns SET record=json_set(record, '$.pull', json(?)) WHERE id=?",
    JSON.stringify({ number, url, branch: launchBranch(launchId) }),
    launchId,
  );
  s.w.sql(
    "UPDATE writtenWorks SET record=json_set(record, '$.doneAt', '2026-01-01T00:00:00.000Z') WHERE id=?",
    taskId,
  );
  assert.equal((await s.w.run(launchId)).pull?.number, pull.number);
  await s.look();
  const { state, pull: known } = await s.part(1);
  assert.equal(state.kind, "done");
  assert.equal(known?.number, pull.number);
});
