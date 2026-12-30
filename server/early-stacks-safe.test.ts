import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  branchOf,
  grows,
  lands,
  mergeFirst,
  pass,
  stacked,
  type Stacked,
} from "./early-stacks.fixture.ts";
import { resume } from "./early.fixture.ts";
import { memory } from "./repositories.fixture.ts";

// What must never lose work: other people, a stop at any moment, and a GitHub that does not
// answer.

const somebody = (number: number) =>
  `stopped update Somebody else pushed to #${number}. Ducky changed nothing. Bring this commit into the branch on this Mac, then choose Resume.`;

const again = (s: Stacked) => resume({ ...s, start: "" });

test("Somebody else pushed to the branch below", async (t) => {
  const s = await stacked(t);
  const { l, lower, one, two } = s;
  const head = two.head();
  const theirs = l.byOther(lower.branch, { "theirs.ts": "1" });
  await l.look();
  assert.equal(await two.where(), somebody(71));
  assert.deepEqual([two.head(), l.pushed()], [head, 0]);
  assert.equal(l.there(lower.branch), theirs);
  memory.fetch(l.w.root);
  memory.reset(one.path, theirs);
  await again(s);
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.equal(l.there(branchOf(s)), two.head());
  assert.equal(l.pushed(), 1);
});

test("Somebody else pushed to its own branch", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  const head = two.head();
  const theirs = l.byOther(branchOf(s), { "theirs.ts": "1" });
  await grows(s);
  await l.look();
  assert.equal(await two.where(), somebody(72));
  assert.deepEqual([two.head(), l.pushed()], [head, 0]);
  assert.equal(l.there(branchOf(s)), theirs);
  memory.fetch(l.w.root);
  memory.reset(two.path, theirs);
  await again(s);
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.ok(memory.commits(l.w.root).includes(theirs));
  assert.deepEqual(
    (
      await memory.git.statusSince(
        ...([l.w.root, l.early(two.id).start, two.head()] as const),
      )
    ).map((f) => f.path),
    ["theirs.ts", "two.ts"],
  );
});

test("A push of somebody else between the read and the push stays", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  const head = two.head();
  let theirs = "";
  t.after(
    memory.onAsk((name) => {
      if (name === "pushOver" && !theirs)
        theirs = l.byOther(branchOf(s), { "theirs.ts": "1" });
    }),
  );
  await l.look();
  assert.equal(l.there(branchOf(s)), theirs);
  await l.look();
  assert.equal(await two.where(), somebody(72));
  assert.equal(two.head(), head);
  assert.equal(l.there(branchOf(s)), theirs);
  // It is no longer the update to send.
  await again(s);
  assert.equal(l.early(two.id).stack!.push, undefined);
});

// Ducky ends at this question, and starts again with what it wrote.
for (const [when, question, done] of [
  ["before the push", "pushOver", false],
  ["after the push, before the worktree moved", "moveTo", true],
  ["before the records moved", "marksOf", true],
  ["before the start moved", "keepCommit", true],
] as const)
  test(`A stop ${when} gives the same result, with one push`, async (t) => {
    const s = await stacked(t);
    const { l, two } = s;
    const commit = await grows(s);
    let isDown = true;
    const undo = memory.onAsk((name) => {
      if (isDown && name === question) throw Error("stopped");
    });
    t.after(undo);
    await l.look();
    const saved = l.early(two.id).stack!.push!;
    assert.equal(l.there(branchOf(s)), done ? saved.to : saved.from);
    isDown = false;
    await l.look();
    assert.equal(await two.where(), mergeFirst);
    assert.equal(two.head(), saved.to);
    assert.equal(l.there(branchOf(s)), saved.to);
    const early = l.early(two.id);
    assert.deepEqual(
      [early.start, early.stack!.head, early.stack!.push],
      [commit, saved.to, undefined],
    );
    const { reviews } = await two.panel();
    for (const { commit } of reviews)
      assert.ok(await memory.git.contains(l.w.root, saved.to, commit));
    if (done) assert.equal(l.pushed(), 1);
  });

test("Two checks at the same moment push once", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  await Promise.all([l.w.observe(), l.w.observe(), l.look()]);
  assert.equal(await two.where(), mergeFirst);
  assert.deepEqual([l.pushed(), l.hub.links], [1, 1]);
});

test("Without an answer of GitHub, nothing changes", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  l.hub.offline = true;
  const head = two.head();
  await l.look();
  assert.match(await two.where(), /^waiting update Ducky cannot check GitHub/);
  assert.deepEqual([two.head(), l.pushed()], [head, 0]);
  l.hub.offline = false;
  await l.look();
  assert.equal(l.pushed(), 1);
});

test("After an update, a silence does not say that commits are missing", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  l.hub.approved.add(72);
  await grows(s);
  await l.look();
  assert.equal((await two.shown()).stack!.behind, true);
  l.hub.approved.clear();
  let isSilent = false;
  t.after(
    memory.onAsk((name) => {
      if (name === "dropPush") isSilent = true;
      else if (isSilent && name === "remoteBranches") throw Error("private");
    }),
  );
  await l.look();
  assert.ok(isSilent);
  assert.equal(l.pushed(), 1);
  assert.equal((await two.shown()).stack!.behind, undefined);
});

test("An update that GitHub refuses stops after three tries, and Resume tries again", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  const head = two.head();
  const there = l.there(branchOf(s));
  let isRefused = true;
  t.after(
    memory.onAsk((name) => {
      if (isRefused && name === "pushOver")
        throw Object.assign(Error("private"), {
          code: 1,
          stderr:
            "remote: a private text\nTo github\n ! [remote rejected] a -> b (protected branch hook declined)\nerror: failed\n",
        });
    }),
  );
  for (let i = 0; i < 5; i++) await l.look();
  assert.equal(
    await two.where(),
    "stopped update GitHub refused the update of this branch. It says: protected branch hook declined. Correct this, then choose Resume.",
  );
  assert.equal(l.pushed(), 3);
  assert.deepEqual([two.head(), l.there(branchOf(s))], [head, there]);
  isRefused = false;
  const { to } = l.early(two.id).stack!.push!;
  await again(s);
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  // The update that it prepared before, and no other one.
  assert.deepEqual([l.pushed(), l.there(branchOf(s))], [4, to]);
});

test("A change in the worktree during the push is kept", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  let isFirst = true;
  t.after(
    memory.onAsk((name) => {
      if (isFirst && name === "pushOver") two.change("left.ts", "mine");
      if (name === "pushOver") isFirst = false;
    }),
  );
  await l.look();
  assert.equal(
    await two.where(),
    "waiting update The update of this branch is ready, but the worktree of this task has uncommitted changes. Undo or stash them. Then Ducky goes on by itself.",
  );
  const to = l.there(branchOf(s));
  assert.notEqual(two.head(), to);
  assert.deepEqual(await memory.git.uncommittedFiles(two.path), ["left.ts"]);
  l.remove(two.path, "left.ts");
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.deepEqual([two.head(), l.pushed()], [to, 1]);
});

test("A commit in the worktree during the push is kept", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  const before = two.head();
  let mine = "";
  t.after(
    memory.onAsk((name) => {
      if (mine || name !== "pushOver") return;
      l.put(two.path, { "mine.ts": "mine" });
      memory.add(two.path);
      mine = memory.commit(two.path, "Mine");
    }),
  );
  await l.look();
  const to = l.there(branchOf(s));
  assert.equal(
    await two.where(),
    `waiting update The update of this branch is ready, but the worktree of this task has new commits. Run \`git rebase --no-autosquash --no-update-refs --onto ${to} ${before}\` there. Then Ducky goes on by itself.`,
  );
  assert.equal(two.head(), mine);
});

test("A push that worked without an answer goes on at once", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  t.after(
    memory.onAsk((name) => {
      if (name !== "pushOver") return;
      l.publish(branchOf(s), l.early(two.id).stack!.push!.to);
      throw Error("private");
    }),
  );
  await l.w.observe();
  assert.equal(await two.where(), mergeFirst);
  assert.deepEqual([l.pushed(), two.head()], [1, l.there(branchOf(s))]);
});

test("An approval that went away before the end of an update is on the page", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  l.hub.approved.add(72);
  l.hub.dismisses = false;
  await grows(s);
  let isDown = true;
  t.after(
    memory.onAsk((name) => {
      if (!isDown || name !== "moveTo") return;
      l.hub.approved.clear();
      throw Error("private");
    }),
  );
  await l.look();
  assert.ok(l.early(two.id).stack!.push);
  isDown = false;
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.ok((await two.shown()).stack!.approvalLost);
});

test("An approval that a push of the owner removed is not about an update", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  l.hub.approved.add(72);
  await l.look();
  await two.write({ "two.ts": "more" }, "More");
  l.publish(branchOf(s));
  l.hub.approved.clear();
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.equal((await two.shown()).stack!.approvalLost, undefined);
  assert.equal(l.early(two.id).stack!.head, two.head());
});

test("A stop of the owner ends the updates", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  await l.w.post("workflows", { type: "stop", id: two.id });
  await l.look();
  assert.equal(l.pushed(), 0);
});

test("A stop of the owner counts until the push", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  await grows(s);
  // Once the update is saved, while Ducky reads the branch on GitHub.
  let isSaved = false;
  t.after(
    memory.onAsk((name) => {
      if (name === "keepPush") isSaved = true;
      if (isSaved && name === "remoteBranches")
        l.w.sql(
          'UPDATE workflowRuns SET record=json_set(record, \'$.dismissed\', json(\'true\'), \'$.state\', json(\'{"kind":"stopped","step":"update","reason":"You stopped it."}\')) WHERE id=?',
          two.id,
        );
    }),
  );
  await l.look();
  assert.equal(l.pushed(), 0);
});

test("After the merge below, only the state of the upper one counts", async (t) => {
  const s = await stacked(t);
  const { l, one, two } = s;
  one.change("left.ts");
  l.hub.others.add(71);
  await lands(s);
  await l.look();
  pass(t);
  await l.look();
  await l.look();
  assert.match(await two.where(), /^ready/);
  assert.equal(l.pushed(), 1);
});
