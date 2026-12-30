import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lands,
  opened,
  ready,
  stacked,
  pass,
  branchOf,
} from "./early-stacks.fixture.ts";
import { type MergeWay, ownFiles, updates } from "./early.fixture.ts";
import { memory } from "./repositories.fixture.ts";

for (const way of ["squash", "merge"] as MergeWay[]) {
  test(`After a ${way} below, GitHub updates the branch and the worktree follows`, async (t) => {
    const s = await stacked(t);
    const { l, two } = s;
    const { start } = l.early(two.id);
    await lands(s, way);
    await l.look();
    assert.equal(
      await two.where(),
      "waiting update GitHub updates its branch after the merge of #71.",
    );
    const now = l.updatesAbove(72, start);
    l.w.end(two.author);
    await l.look();
    assert.match(await two.where(), /^ready/);
    assert.equal(two.head(), now);
    assert.equal(l.pushed(), 0);
    assert.deepEqual(await ownFiles(l, now), ["two.ts"]);
    assert.ok(l.early(two.id).end);
    const { reviews } = await two.panel();
    for (const { commit } of reviews)
      assert.ok(await memory.git.contains(l.w.root, now, commit));
  });

  test(`After a ${way} below, Ducky updates the branch when GitHub does nothing`, async (t) => {
    const s = await stacked(t);
    const { l, two } = s;
    await lands(s, way);
    await l.look();
    pass(t);
    await l.look();
    assert.deepEqual(l.hub.bases, ["72 main"]);
    await l.look();
    assert.match(await two.where(), /^ready/);
    assert.equal(l.pushed(), 1);
    assert.equal(l.there(branchOf(s)), two.head());
    assert.deepEqual(await ownFiles(l, two.head()), ["two.ts"]);
    assert.deepEqual(l.early(two.id).end!.way, "merge");
    await l.look();
    assert.equal(l.pushed(), 1);
  });
}

test("After the merge below, the owner can bring the code in, and Ducky only changes the base", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  const { start } = l.early(two.id);
  await lands(s);
  memory.fetch(l.w.root);
  const now = memory.replay(l.treeOf(two.id), "origin/main", start);
  l.publish(branchOf(s));
  await l.look();
  pass(t);
  await l.look();
  await l.look();
  assert.deepEqual(l.hub.bases, ["72 main"]);
  assert.match(await two.where(), /^ready/);
  assert.deepEqual([l.pushed(), two.head()], [0, now]);
});

test("Without a link, nothing waits for GitHub after the merge below", async (t) => {
  const s = await ready(t);
  const { l, two } = s;
  l.hub.refuses = "never";
  await lands(await opened(s));
  await l.look();
  await l.look();
  assert.match(await two.where(), /^ready/);
  assert.deepEqual([l.pushed(), l.hub.bases], [1, ["72 main"]]);
});

test("The branch of GitHub with other changes is not taken", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  const { start } = l.early(two.id);
  await lands(s);
  await l.look();
  l.updatesAbove(72, start);
  const theirs = l.byOther(branchOf(s), { "two.ts": "theirs" });
  const head = two.head();
  await l.look();
  assert.match(
    await two.where(),
    /^stopped update Somebody else pushed to #72/,
  );
  assert.deepEqual([two.head(), l.there(branchOf(s))], [head, theirs]);
  assert.equal(l.pushed(), 0);
});

test("A pull request closed below stops the updates", async (t) => {
  const s = await stacked(t);
  const { l, lower, two } = s;
  lower.state = "CLOSED";
  await l.look();
  assert.match(
    await two.where(),
    /^waiting update .*#71 was closed without a merge.*Ducky updates, closes and merges nothing\.$/,
  );
  assert.deepEqual([l.pushed(), l.hub.bases], [0, []]);
});

test("A merge below before the opening goes on as with the first choice", async (t) => {
  const s = await ready(t);
  const { l, two } = s;
  await l.opens(1);
  await l.land(1);
  await l.look();
  assert.equal(await two.where(), "waiting update");
  assert.equal(l.asked().length, 1);
  await updates({ ...s, start: "" });
  assert.equal(await two.where(), "waiting open");
  const { prompt } = l.w.state.sent.at(-1)!;
  assert.match(prompt, /against `main`/);
  assert.doesNotMatch(prompt, /Merge #71 first/);
  assert.equal(l.early(two.id).stack, undefined);
});

test("A merge below before the owner chose Open PR changes what it opens on", async (t) => {
  const s = await ready(t, { openPR: false });
  const { l, one, two } = s;
  await l.opens(1);
  l.w.end(one.author);
  await l.look();
  assert.equal(l.early(two.id).stack!.number, 71);
  await l.land(1);
  await l.look();
  assert.equal(l.early(two.id).stack, undefined);
  await updates({ ...s, start: "" });
  assert.equal(await two.where(), "waiting open Choose Open PR.");
  const { unsent } = (await l.w.read()).agents.find(
    (a) => a.id === two.author,
  )!;
  assert.equal(unsent!.below, undefined);
});
