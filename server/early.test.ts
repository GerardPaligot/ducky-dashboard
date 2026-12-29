import "../testing/setup.ts";
import {
  earlyWorld,
  pair,
  started,
  updates,
  waiting,
  waits,
} from "./early.fixture.ts";
import { ask } from "./final.fixture.ts";
import { found } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { leadBot } from "./roadmaps.fixture.ts";
import { startRef } from "./git-joins.ts";
import { uuid } from "./workflows.fixture.ts";
import { worktreeRemoval } from "../shared/schema/worktrees.ts";
import { folder } from "../testing/folder.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

const { git } = memory;

test("A review reads only the files of its task, also when the default branch moved", async (t) => {
  const { l, two } = await started(t);
  const files = async () =>
    (await two.reads()).body.files.map((f: { path: string }) => f.path);
  assert.deepEqual(await files(), ["two.ts"]);
  l.advance({ "other.ts": "other" });
  memory.fetch(l.w.root);
  assert.deepEqual(await files(), ["two.ts"]);
});

test("A task that started early waits for the merge before its pull request", async (t) => {
  const { l, two } = await waiting(t);
  assert.equal(await two.where(), waits);
  assert.equal(l.asked().length, 0);
  // Nothing was sent, and Open PR says why.
  const { agents } = await l.w.read();
  const { unsent } = agents.find((a) => a.id === two.author)!;
  assert.equal(
    unsent!.blocked,
    "This work contains code of “Issue 1” that is not merged yet. Ducky opens its pull request after that.",
  );
  const run = await two.shown();
  assert.deepEqual(run.updates, { ids: [] });
  assert.deepEqual(
    run.steps.map((s) => s.id),
    ["code", "commit", "review", "fix", "update", "open"],
  );
});

test("A closed pull request needs the owner, and its merge lets the task go on", async (t) => {
  const { l, two, start } = await waiting(t);
  const pull = await l.pull(1);
  pull.state = "CLOSED";
  await l.look();
  const lost = (why: string) =>
    `waiting update This task contains the code of “Issue 1” (${start.slice(0, 8)}), which is not on the default branch: ${why}. Its work is kept. Merge that pull request, or stop this task.`;
  assert.equal(await two.where(), lost("#71 was closed without a merge"));
  const { state } = await two.shown();
  assert.ok(state.kind === "waiting" && state.you);
  pull.state = "OPEN";
  await l.look();
  assert.equal(await two.where(), waits);
  await l.land(1);
  await l.look();
  assert.equal(await two.where(), "waiting update");
});

test("Earlier work that is lost needs the owner once no agent works", async (t) => {
  const { l, two } = await started(t);
  await l.pull(1);
  await two.reviews([found("The list is empty.", { file: "two.ts" })]);
  await l.look();
  l.pulls[0].state = "CLOSED";
  await l.look();
  assert.equal(await two.where(), "waiting fix");
  // It answers nothing, and that matters less now.
  l.w.end(two.author);
  await l.look();
  assert.match(
    await two.where(),
    /^waiting fix This task contains the code of “Issue 1”/,
  );
});

test("Only a commit of its own makes a task ready for its review", async (t) => {
  const l = await earlyWorld(t);
  await l.run(pair());
  await l.code(1, { "one.ts": "one" });
  const two = await l.task(2);
  await two.ready();
  await l.look();
  assert.doesNotMatch(await two.where(), /review/);
});

test("A step that the owner left out, or a merge somewhere else, needs the owner", async (t) => {
  const { l, two } = await waiting(t);
  const pull = await l.pull(1);
  await l.land(1);
  pull.base = "other";
  await l.look();
  assert.match(
    await two.where(),
    /#71 was merged into other, which is not the default branch/,
  );
});

test("Nothing changes while GitHub or Git does not answer", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  l.w.state.githubDown = true;
  await l.look();
  assert.match(await two.where(), /^waiting update Ducky cannot check GitHub/);
  l.w.state.githubDown = false;
  await l.land(1);
  const again = memory.fail(1, "tryJoin");
  await l.look();
  assert.equal(await two.where(), "waiting update Ducky cannot check Git.");
  again();
  await l.look();
  assert.equal(l.asked().length, 1);
  const other = memory.fail(1, "marksOf");
  await updates(s);
  assert.equal(await two.where(), "waiting update Ducky cannot check Git.");
  other();
  await l.look();
  assert.equal(await two.where(), "waiting open");
});

test("Two checks at once, and a restart, send one message", async (t) => {
  const { l } = await waiting(t);
  await l.land(1);
  await Promise.all([l.w.observe(), l.w.observe(), l.w.observe()]);
  await l.w.restart();
  await l.look();
  assert.equal(l.asked().length, 1);
});

test("Open PR stays closed for a task that was stopped before the merged code", async (t) => {
  const { l, two } = await waiting(t);
  const blocked = async () => {
    const { agents } = await l.w.read();
    return agents.find((a) => a.id === two.author)!.unsent!.blocked;
  };
  const why =
    "This task was stopped before it got the merged code of “Issue 1”, so Ducky does not send its work.";
  await l.w.post("workflows", { type: "stop", id: two.id });
  assert.equal(await blocked(), why);
  await l.land(1);
  memory.fetch(l.w.root);
  await l.look();
  assert.equal(await blocked(), why);
  await l.busy(2);
  assert.equal(await blocked(), why);
});

test("A step that was stopped, or left out of the plan, needs the owner", async (t) => {
  const { l, one, two } = await waiting(t);
  await l.w.post("workflows", { type: "stop", id: one.id });
  l.w.end(one.author);
  l.w.pass(10);
  await l.look();
  assert.match(await two.where(), /it was stopped without a pull request\./);
  const { id } = (await l.approved())!;
  const answer = await l.send({ type: "leave", id, launchId: one.id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await l.look();
  assert.match(await two.where(), /you left it out of its plan\./);
});

test("An earlier step that needs the owner does not hold back the review", async (t) => {
  const l = await earlyWorld(t);
  await l.run(pair());
  const one = await l.code(1, { "one.ts": "one" });
  await one.approved();
  const two = await l.task(2);
  // It was asked for its pull request, and opened none.
  l.w.end(one.author);
  l.w.pass(10);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "held");
  await two.write({ "two.ts": "two" });
  await two.ready();
  await l.look();
  assert.equal(await two.where(), "waiting review");
  await two.approved();
  assert.equal(await two.where(), waits);
});

test("The final check knows how the task started", async (t) => {
  const s = await started(t, { final: leadBot });
  const { l, two } = s;
  await two.approved();
  await l.land(1);
  await l.look();
  await updates(s);
  await l.pull(2);
  l.w.end(two.author);
  await l.look();
  const { body, status } = await ask(l.w);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.startedEarly, {
    tasks: [{ id: "example/app#1", title: "Issue 1" }],
    updatedBy: "author",
    filesWithConflict: [],
    note: "This task started from code that was not merged yet. Check that it fits the merged code.",
  });
  assert.equal(body.reviewedCommit, two.head());
});

test("An earlier step that starts again is still the one to wait for", async (t) => {
  const { l, one, two } = await waiting(t);
  await l.w.post("workflows", { type: "stop", id: one.id });
  l.w.end(one.author);
  l.w.pass(10);
  await l.look();
  const { id } = (await l.approved())!;
  const answer = await l.send({ type: "retry", id, launchId: one.id });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await l.look();
  const again = await l.code(1, { "one.ts": "again" });
  assert.notEqual(again.id, one.id);
  assert.equal(await two.where(), waits);
  await l.land(1);
  await l.look();
  assert.equal(await two.where(), "waiting update");
});

test("Changes lists only the files of the task, before and after the merged code", async (t) => {
  const s = await waiting(t);
  const { l, one, two } = s;
  const files = async (id: string) => {
    const { body, status } = await l.w.get("changes?id=" + id);
    assert.equal(status, 200, JSON.stringify(body));
    return body.files.map((f: { path: string }) => f.path);
  };
  assert.deepEqual(await files(two.author), ["two.ts"]);
  assert.deepEqual((await files(one.author)).sort(), ["both.ts", "one.ts"]);
  await l.land(1, "merge");
  await l.look();
  await updates(s);
  assert.equal(await two.where(), "waiting open");
  assert.deepEqual(await files(two.author), ["two.ts"]);
});

test("The removal of a worktree takes the starts of the tasks that are over", async (t) => {
  const { l, two, start } = await waiting(t);
  const { root } = l.w;
  const spare = join(folder("spare"), "spare");
  memory.addWorktree(root, spare, { create: "spare", from: "origin/main" });
  await git.keepCommit(root, uuid(99), start);
  rmSync(spare, { recursive: true });
  const { body } = await l.w.get("worktrees");
  const row = body.worktrees.find((r: { id: string }) => r.id === spare);
  const answer = await l.w.post("worktrees/remove", {
    ...{ place: {}, worktrees: [worktreeRemoval.strip().parse(row)] },
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const left = async () =>
    [...(await git.refs(root, [startRef("")])).keys()].join();
  for (let i = 0; i < 100 && (await left()).includes(","); i++)
    await setTimeout(20);
  assert.equal(await left(), startRef(two.id));
});
