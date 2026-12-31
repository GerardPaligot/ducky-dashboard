import "../testing/setup.ts";
import {
  earlyWorld,
  ownFiles,
  pair,
  resume,
  started,
  updates,
  waiting,
  waits,
  type EarlyWorld,
  type MergeWay,
} from "./early.fixture.ts";
import { launchBranch } from "../shared/launch.ts";
import { chosen, keyOf, sendName } from "./branches.fixture.ts";
import { dropStarts } from "./early.ts";
import { endOf as updateEnd } from "./early-updates.ts";
import { startRef } from "./git-joins.ts";
import { hashOf } from "./leads.ts";
import { found } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { after, step } from "./roadmaps.fixture.ts";
import { openStores } from "./storage/index.ts";
import { openWorkflows } from "./storage/workflows.ts";
import { uuid } from "./workflows.fixture.ts";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";

const { git } = memory;
const conflictBot = uuid(4);

for (const way of ["merge", "squash", "rebase"] as MergeWay[])
  test(`After a ${way}, the branch gets the merged code and opens its pull request`, async (t) => {
    const { l, two } = await started(t);
    await two.reviews([found("The list is empty.", { file: "two.ts" })]);
    await l.look();
    const fixed = await two.fixes();
    await l.look();
    assert.equal(await two.where(), waits);
    await l.land(1, way);
    // Somebody merges something else before and after the message.
    l.advance({ "before.ts": "before" });
    await l.look();
    assert.equal(await two.where(), "waiting update");
    const [message] = l.asked();
    assert.match(message.prompt, way === "merge" ? /git merge/ : /git rebase/);
    assert.equal(l.asked().length, 1);
    l.advance({ "after.ts": "after" });
    memory.fetch(l.w.root);
    two.update();
    l.w.end(two.author);
    await l.look();
    assert.equal(await two.where(), "waiting open");
    const head = two.head();
    assert.deepEqual((await ownFiles(l, head)).sort(), [
      "src/app.ts",
      "two.ts",
    ]);
    const { findings, reviews, reports } = await two.panel();
    for (const { commit } of [...findings, ...reviews, ...reports])
      assert.ok(await git.contains(l.w.root, head, commit));
    const [{ answer }] = findings;
    assert.ok(answer?.kind === "fixed");
    assert.ok(await git.contains(l.w.root, head, answer.commit));
    assert.equal(answer.commit === fixed, way === "merge");
    assert.deepEqual((await two.shown()).updates!.done, true);
    // Nothing needs the start any more.
    assert.throws(() => memory.id(l.w.root, startRef(two.id)));
    await l.pull(2);
    l.w.end(two.author);
    await l.look();
    assert.match(await two.where(), /^ready/);
  });

const notThere =
  "stopped update The branch of this task does not have the merged code yet. Read the answer of its agent, then choose Resume.";

test("A branch without the merged code stops the task, and Resume asks again", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  await l.land(1);
  await l.look();
  l.w.end(two.author);
  await l.look();
  assert.equal(await two.where(), notThere);
  assert.equal((await resume(s)).status, 200);
  await l.look();
  assert.equal(l.asked().length, 2);
  await updates(s);
  assert.equal(await two.where(), "waiting open");
});

test("The owner can bring the merged code in by hand", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  await l.land(1);
  await l.look();
  l.w.end(two.author);
  await l.look();
  two.update();
  assert.equal((await resume(s)).status, 200);
  await l.look();
  assert.equal(await two.where(), "waiting open");
  assert.equal(l.asked().length, 1);
  assert.deepEqual(await ownFiles(l, two.head()), ["two.ts"]);
});

test("When the author is gone, the owner gets the command to run", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  l.w.state.agents = l.w.state.agents.filter((a) => a.id !== two.author);
  await l.land(1);
  await l.look();
  assert.match(
    await two.where(),
    /^stopped update .+ You can also run `git rebase [^`]+` in its worktree, then choose Resume\.$/,
  );
});

test("The agent can correct its work in new commits", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  await l.land(1);
  await l.look();
  two.update();
  await two.write({ "two.ts": "it fits" }, "Fit the merged code");
  l.w.end(two.author);
  await l.look();
  assert.equal(await two.where(), "waiting open");
});

test("Other commits without the merged code are not enough", async (t) => {
  const s = await waiting(t);
  const { l, two, start } = s;
  await l.land(1);
  await l.look();
  memory.reset(two.path, start);
  await two.write({ "two.ts": "again" }, "Second");
  l.w.end(two.author);
  await l.look();
  assert.equal(await two.where(), notThere);
});

test("A pull request that the owner opened needs no message", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  await l.pull(2);
  await l.look();
  assert.equal(await two.where(), waits);
  await l.land(1);
  await l.look();
  assert.equal(l.asked().length, 0);
  assert.equal((await two.shown()).updates!.done, true);
});

test("Work that nobody committed holds back the message", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  two.change("left.ts");
  await l.land(1);
  await l.look();
  assert.match(
    await two.where(),
    /^stopped update .*not ready for the merged code.*left\.ts/,
  );
  assert.equal(l.asked().length, 0);
});

test("The earlier task can change after the start", async (t) => {
  const s = await waiting(t);
  const { l, one, two, start } = s;
  await one.write({ "one.ts": "better" }, "Later");
  await l.land(1);
  await l.look();
  const [{ prompt }] = l.asked();
  assert.ok(prompt.includes(start), prompt);
  assert.match(prompt, /No file changed on both sides/);
  await updates(s);
  assert.equal(await two.where(), "waiting open");
  assert.deepEqual(await ownFiles(l, two.head()), ["two.ts"]);
});

// The merged code and the second task change the same file.
async function rival(t: TestContext, conflicts?: string) {
  const l = await earlyWorld(t, { conflicts });
  await l.run(pair());
  const one = await l.code(1, { "both.ts": "one" });
  const start = one.head();
  await one.approved();
  const two = await l.task(2);
  await two.write({ "both.ts": "two" }, "Second");
  await two.ready();
  await l.look();
  await two.approved();
  await one.write({ "both.ts": "later" }, "Later");
  await l.land(1);
  await l.look();
  // Who solves it replays the work on the merged code.
  const solve = async () => {
    memory.fetch(l.w.root);
    memory.reset(two.path, "origin/main");
    await two.write({ "both.ts": "later and two" }, "Second");
  };
  return { l, one, two, start, solve };
}

test("A conflict goes to the bot, then to the author with the same files", async (t) => {
  const { l, two, solve } = await rival(t, conflictBot);
  const [bot] = l.asked();
  assert.equal(await two.where(), "waiting update");
  assert.match(bot.prompt, /git rebase .*--onto/);
  assert.match(bot.prompt, /both sides: \["both\.ts"\]/);
  const { ids } = (await two.shown()).updates!;
  assert.equal(l.w.state.started.at(-1)!.requestId, ids[0]);
  await solve();
  l.w.end(l.w.agent(ids[0]));
  await l.look();
  const author = l.w.state.sent.findLast((s) =>
    s.prompt.includes("are merged now"),
  )!;
  assert.equal(author.id, two.author);
  assert.match(author.prompt, /has the merged code already/);
  assert.match(author.prompt, /both sides: \["both\.ts"\]/);
  assert.ok(author.prompt.includes(two.head()));
  l.w.end(two.author);
  await l.look();
  assert.equal(await two.where(), "waiting open");
});

test("Without a bot, a conflict goes to the author", async (t) => {
  const { l, two, solve } = await rival(t, "author");
  assert.deepEqual(
    l.asked().map((s) => "id" in s && s.id),
    [two.author],
  );
  await solve();
  l.w.end(two.author);
  await l.look();
  assert.equal(await two.where(), "waiting open");
});

test("When nobody fixes conflicts, the owner gets the files and the command", async (t) => {
  const { l, two } = await rival(t);
  assert.match(
    await two.where(),
    /^stopped update The merged code conflicts with this work in both\.ts, and nobody.*`git rebase [^`]+`/,
  );
  assert.equal(l.asked().length, 0);
});

test("A finish that a crash cut gives the same result", async (t) => {
  const s = await started(t);
  const { l, two } = s;
  await two.reviews([found("The list is empty.", { file: "two.ts" })]);
  await l.look();
  await two.fixes();
  await l.look();
  await l.land(1);
  await l.look();
  two.update();
  l.w.end(two.author);
  const record = () => {
    const db = new DatabaseSync(l.w.dbPath);
    const row = db
      .prepare("SELECT record FROM workflowRuns WHERE id=?")
      .get(two.id)!;
    db.close();
    return String(row.record);
  };
  const before = record();
  await l.look();
  const { findings, reviews } = await two.panel();
  const done = JSON.parse(record());
  // The commits of the findings moved, and the task does not know it.
  l.w.sql("UPDATE workflowRuns SET record=? WHERE id=?", before, two.id);
  l.w.end(two.author);
  await l.look();
  const again = await two.panel();
  assert.deepEqual([again.findings, again.reviews], [findings, reviews]);
  const now = JSON.parse(record());
  assert.deepEqual(now.local, done.local);
  assert.equal(now.early.end.onto, done.early.end.onto);
});

test("The same start and update work with Orca", async (t) => {
  const s = await waiting(t, {}, "orca");
  const { l, two } = s;
  assert.equal(await two.where(), waits);
  await l.land(1);
  await l.look();
  await updates(s);
  assert.equal(await two.where(), "waiting open");
  assert.deepEqual(await ownFiles(l, two.head()), ["two.ts"]);
});

const endOf = (l: EarlyWorld, id: string) => {
  const store = openWorkflows(l.w.dbPath);
  const { end } = store.run(id)!.early!;
  store.close();
  return end;
};

test("The files that had a conflict stay known after a solution by hand", async (t) => {
  const s = await rival(t);
  const { l, two, solve } = s;
  await solve();
  assert.equal((await resume(s)).status, 200);
  await l.look();
  assert.equal(await two.where(), "waiting open");
  assert.equal(l.asked().length, 0);
  assert.deepEqual(endOf(l, two.id)!.conflicts, ["both.ts"]);
});

test("They stay known when the bot solved them and the author is gone", async (t) => {
  const s = await rival(t, conflictBot);
  const { l, two, solve } = s;
  const { ids } = (await two.shown()).updates!;
  await solve();
  l.w.state.agents = l.w.state.agents.filter((a) => a.id !== two.author);
  l.w.end(l.w.agent(ids[0]));
  await l.look();
  assert.match(await two.where(), /^stopped update/);
  assert.equal((await resume(s)).status, 200);
  await l.look();
  assert.deepEqual(endOf(l, two.id)?.conflicts, ["both.ts"]);
});

test("They stay known when the owner opens the pull request", async (t) => {
  const { l, two } = await rival(t);
  const early = openWorkflows(l.w.dbPath).run(two.id)!.early!;
  const pull = { head: two.head() } as Parameters<typeof updateEnd>[3];
  const below = { kind: "merged" as const, commits: [], main: two.head() };
  const { conflicts, way } = updateEnd(early, below, undefined, pull);
  assert.deepEqual([way, conflicts], ["pull", ["both.ts"]]);
});

for (const way of ["merge", "squash", "rebase"] as MergeWay[])
  test(`After a ${way} of two earlier steps, the branch gets both`, async (t) => {
    const l = await earlyWorld(t);
    await l.run([
      ...[step(1), step(2)],
      step(3, { after: after(["step-1", "code"], ["step-2", "code"]) }),
    ]);
    const one = await l.code(1, { "one.ts": "one" });
    const two = await l.code(2, { "two.ts": "two" });
    const three = await l.task(3);
    await three.write({ "three.ts": "three" }, "Third");
    await three.ready();
    await l.look();
    await three.approved();
    await one.approved();
    await two.approved();
    await l.land(1, way);
    await l.look();
    assert.equal(l.asked().length, 0);
    assert.match(await three.where(), /merge of “Issue 2”\.$/);
    await l.land(2, way);
    await l.look();
    const [message] = l.asked();
    assert.match(message.prompt, way === "merge" ? /git merge/ : /git rebase/);
    three.update();
    l.w.end(three.author);
    await l.look();
    assert.equal(await three.where(), "waiting open");
    assert.deepEqual(await ownFiles(l, three.head()), ["three.ts"]);
    assert.throws(() => memory.id(l.w.root, startRef(three.id)));
  });

test("The start of a task goes with its worktree, and only then", async (t) => {
  const { l, two, start } = await waiting(t);
  const { root, dbPath } = l.w;
  const stores = openStores(dbPath);
  t.after(() => stores.close());
  const kept = () => {
    try {
      return memory.id(root, startRef(two.id));
    } catch {
      return undefined;
    }
  };
  const drop = () => dropStarts({ disk: diskHere, git }, stores, root);
  // Nothing knows this one, as after a start that was refused.
  await git.keepCommit(root, uuid(99), start);
  await l.w.post("workflows", { type: "stop", id: two.id });
  await drop();
  assert.equal(kept(), start);
  assert.throws(() => memory.id(root, startRef(uuid(99))));
  rmSync(two.path, { recursive: true });
  await drop();
  assert.equal(kept(), undefined);
});

test("An early task gets a name for its branch only after the merges that it waits for", async (t) => {
  const s = await waiting(t);
  const { l, two } = s;
  const key = "k".repeat(43);
  const stores = openStores(l.w.dbPath);
  t.after(() => stores.close());
  stores.branches.saveKey(two.id, hashOf(key), false);
  const ask = () => sendName(l.w, key, { name: chosen });
  const early = await ask();
  assert.equal(early.status, 409);
  assert.match(early.body.error, /is not merged yet. Do not push/);
  // It is no refusal of the name.
  assert.equal(stores.branches.of(two.id), undefined);
  await l.land(1);
  await l.look();
  await updates(s);
  assert.equal(await two.where(), "waiting open");
  // Its message has a key of its own.
  assert.equal((await ask()).status, 401);
  const own = keyOf(l.w.state.sent.at(-1)!.prompt);
  const named = await sendName(l.w, own, { name: chosen });
  assert.equal(named.body.push, chosen);
  const { local, remote } = stores.branches.of(two.id)!;
  assert.deepEqual([local, remote], [launchBranch(two.id), chosen]);
  assert.equal((await git.upstreams(l.w.root)).get(local), chosen);
});
