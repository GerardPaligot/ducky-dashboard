import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  blocked,
  grows,
  lands,
  opened,
  ready,
  stacked,
  pass,
  branchOf,
  mergeFirst,
  type Stacked,
} from "./early-stacks.fixture.ts";
import { ownFiles, resume } from "./early.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

const conflictBot = uuid(4);

test("A new commit below gives one push, only of the branch above", async (t) => {
  const s = await stacked(t);
  const { l, lower, two } = s;
  const before = two.head();
  const commit = await grows(s);
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.equal(l.pushed(), 1);
  const now = two.head();
  assert.notEqual(now, before);
  assert.equal(l.there(branchOf(s)), now);
  assert.equal(l.there(lower.branch), commit);
  assert.ok(await memory.git.contains(l.w.root, now, commit));
  const early = l.early(two.id);
  assert.equal(early.start, commit);
  assert.equal(early.stack!.head, now);
  assert.equal(early.stack!.push, undefined);
  assert.throws(() => memory.id(l.w.root, "refs/ducky/push/" + two.id));
  await l.look();
  assert.equal(l.pushed(), 1);
});

for (const [name, dismisses, pushed] of [
  ["removes approvals", true, 0],
  ["keeps approvals", false, 1],
  ["cannot be read", undefined, 0],
] as const)
  test(`An approved pull request below new commits, when the rule ${name}`, async (t) => {
    const s = await stacked(t);
    const { l, two } = s;
    l.hub.dismisses = dismisses;
    l.hub.approved.add(72);
    await grows(s);
    await l.look();
    assert.equal(l.pushed(), pushed);
    const { stack } = await two.shown();
    assert.equal(stack!.behind, pushed ? undefined : true);
    if (pushed) return;
    assert.equal(
      await two.where(),
      "waiting update It is behind #71. An update now would remove its approval, so Ducky waits for the merge of #71. A new approval will probably be needed after it.",
    );
    // Without the approval, nothing holds it back.
    l.hub.approved.clear();
    await l.look();
    assert.equal(l.pushed(), 1);
    const after = (await two.shown()).stack!;
    assert.deepEqual(
      [after.behind, after.approvalLost],
      [undefined, undefined],
    );
  });

test("The rules are read once while an approval holds back the update", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  l.hub.approved.add(72);
  await grows(s);
  l.hub.rules = 0;
  for (let i = 0; i < 5; i++) await l.look();
  assert.deepEqual([l.hub.rules, l.pushed()], [1, 0]);
  // The owner can take the rule away.
  l.hub.dismisses = false;
  pass(t, 601);
  await l.look();
  assert.equal(l.pushed(), 1);
  assert.equal(await two.where(), mergeFirst);
});

test("An update that removes an approval is on the page", async (t) => {
  const s = await stacked(t);
  const { l, two } = s;
  l.hub.approved.add(72);
  await l.look();
  await grows(s);
  await l.look();
  await lands(s);
  await l.look();
  pass(t);
  await l.look();
  assert.equal(l.pushed(), 1);
  assert.equal((await two.shown()).stack!.approvalLost, true);
});

// A solution that is only in the merge commit.
const solves = async ({ l, two }: Pick<Stacked, "l" | "two">) => {
  memory.fetch(l.w.root);
  const other = l.advance({ "other.ts": "other" });
  memory.fetch(l.w.root);
  memory.join(two.path, other);
  return two.head();
};

const merged = (state: string) =>
  assert.match(
    state,
    /^waiting update Its branch has a merge commit.*Ducky replays and pushes nothing\. Make its history linear, or wait for the merge of #71, then merge the default branch into it and push\.$/,
  );

test("A merge commit holds back a pull request that did not open yet", async (t) => {
  const s = await ready(t);
  const { l, one, two } = s;
  const head = await solves(s);
  const lower = await l.opens(1);
  l.w.end(one.author);
  await grows({ ...s, lower });
  const sent = l.w.state.sent.length;
  await l.look();
  merged(await two.where());
  assert.deepEqual([two.head(), l.pushed()], [head, 0]);
  assert.equal(
    l.w.state.sent.slice(sent).filter((m) => m.id === two.author).length,
    0,
  );
});

for (const when of ["with a new commit below", "after the merge below"])
  test(`A merge commit in its branch is never moved or pushed ${when}`, async (t) => {
    const s = await stacked(t);
    const { l, two } = s;
    const there = l.there(branchOf(s));
    const head = await solves(s);
    if (when === "after the merge below") await lands(s);
    else await grows(s);
    const asked = l.w.state.sent.length + l.w.state.started.length;
    await l.look();
    pass(t);
    await l.look();
    merged(await two.where());
    assert.equal((await two.shown()).state.kind, "waiting");
    assert.deepEqual([two.head(), l.pushed()], [head, 0]);
    assert.equal(l.there(branchOf(s)), there);
    assert.equal(l.w.state.sent.length + l.w.state.started.length, asked);
    if (when !== "after the merge below") return;
    // Its base is right, so the owner can finish it.
    assert.deepEqual(l.hub.bases, ["72 main"]);
    memory.fetch(l.w.root);
    memory.join(two.path, "origin/main");
    l.publish(branchOf(s));
    await l.look();
    assert.match(await two.where(), /^ready/);
    assert.equal(l.pushed(), 0);
  });

test("A merge commit in the branch below stops nothing", async (t) => {
  const s = await stacked(t);
  const { l, lower, one, two } = s;
  const other = l.advance({ "other.ts": "other" });
  memory.fetch(l.w.root);
  memory.join(one.path, other);
  l.publish(lower.branch);
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.equal(l.pushed(), 1);
  // The next one starts after that merge.
  await grows(s);
  await l.look();
  assert.equal(l.pushed(), 2);
});

const rivals = { "one.ts": "two", "two.ts": "two" };

test("A conflict goes to the bot, and nothing is pushed before it solved it", async (t) => {
  const s = await ready(t, { conflicts: conflictBot }, rivals);
  const o = await opened(s);
  const { l, two } = o;
  const there = l.there(branchOf(o));
  const commit = await grows(o);
  await l.look();
  assert.equal(await two.where(), "waiting update");
  const bot = l.w.state.started.at(-1)!;
  assert.match(bot.prompt, /The code of #71, .* It is not merged yet\./);
  assert.match(bot.prompt, /Do not push/);
  assert.ok(bot.prompt.includes("--onto " + commit));
  assert.deepEqual([l.pushed(), l.there(branchOf(o))], [0, there]);
  memory.reset(two.path, commit);
  await two.write({ "one.ts": "both", "two.ts": "two" }, "Second");
  l.w.end(l.w.agent(bot.requestId));
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.equal(l.pushed(), 1);
  assert.equal(l.there(branchOf(o)), two.head());
  const early = l.early(two.id);
  assert.deepEqual([early.start, early.sends], [commit, undefined]);
  assert.deepEqual(early.conflicts, ["one.ts"]);
});

// A bot solved the conflict with the new commit below, and Ducky did not look yet.
async function solving(t: TestContext) {
  const o = await opened(await ready(t, { conflicts: conflictBot }, rivals));
  const { l, two } = o;
  const commit = await grows(o);
  await l.look();
  const bot = l.w.state.started.at(-1)!;
  memory.reset(two.path, commit);
  await two.write({ "one.ts": "both", "two.ts": "two" }, "Second");
  const there = l.there(branchOf(o));
  return { ...o, commit, there, ends: () => l.w.end(l.w.agent(bot.requestId)) };
}

for (const [name, act, undo, why] of blocked.filter(
  ([name]) => name !== "commits that nobody pushed",
))
  test(`The solution of a conflict waits with ${name}`, async (t) => {
    const s = await solving(t);
    const { l, there, two } = s;
    await act(s);
    s.ends();
    await l.look();
    await l.look();
    assert.equal(
      await two.where(),
      "waiting update Ducky updates it later: " + why,
    );
    assert.deepEqual([l.pushed(), l.there(branchOf(s))], [0, there]);
    await undo(s);
    await l.look();
    assert.equal(await two.where(), mergeFirst);
    assert.equal(l.there(branchOf(s)), two.head());
  });

test("The solution of a conflict waits when its push would remove an approval", async (t) => {
  const s = await solving(t);
  const { l, there, two } = s;
  l.hub.approved.add(72);
  s.ends();
  await l.look();
  assert.match(
    await two.where(),
    /^waiting update It is behind #71\. An update/,
  );
  assert.deepEqual([l.pushed(), l.there(branchOf(s))], [0, there]);
  const { stack } = await two.shown();
  assert.deepEqual([stack!.behind, stack!.approvalLost], [true, undefined]);
  // After the merge below, the solution goes out, on the default branch.
  await lands(s);
  await l.look();
  pass(t);
  await l.look();
  await l.look();
  assert.match(await two.where(), /^ready/);
  assert.equal(l.there(branchOf(s)), two.head());
  assert.deepEqual((await ownFiles(l, two.head())).sort(), [
    "one.ts",
    "two.ts",
  ]);
});

test("The solution of a conflict stays here when somebody else pushed below", async (t) => {
  const s = await solving(t);
  const { l, lower, one, there, two } = s;
  const theirs = l.byOther(lower.branch, { "theirs.ts": "1" });
  s.ends();
  await l.look();
  await l.look();
  assert.match(
    await two.where(),
    /^stopped update Somebody else pushed to #71/,
  );
  assert.deepEqual([l.pushed(), l.there(branchOf(s))], [0, there]);
  // The owner brings it in, and the solution goes out on top of it.
  memory.fetch(l.w.root);
  memory.reset(one.path, theirs);
  await resume({ ...s, start: "" });
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.equal(l.there(branchOf(s)), two.head());
  assert.equal(l.early(two.id).start, theirs);
});

test("The solution of a conflict does not go over a push of somebody else", async (t) => {
  const s = await solving(t);
  const { l, two } = s;
  const theirs = l.byOther(branchOf(s), { "theirs.ts": "1" });
  // The approval alone would only let it wait.
  l.hub.approved.add(72);
  s.ends();
  await l.look();
  assert.match(
    await two.where(),
    /^stopped update Somebody else pushed to #72/,
  );
  assert.deepEqual([l.pushed(), l.there(branchOf(s))], [0, theirs]);
});

test("The owner can push the solution of a conflict", async (t) => {
  const s = await solving(t);
  const { l, two } = s;
  l.hub.approved.add(72);
  s.ends();
  await l.look();
  assert.equal((await two.shown()).stack!.behind, true);
  l.publish(branchOf(s));
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.deepEqual(
    [l.pushed(), (await two.shown()).stack!.behind],
    [0, undefined],
  );
});

test("A conflict that only the merge below shows goes to the bot too", async (t) => {
  const s = await opened(await ready(t, { conflicts: conflictBot }, rivals));
  const { l, two } = s;
  await lands(s);
  l.advance({ "one.ts": "other" });
  await l.look();
  pass(t);
  await l.look();
  await l.look();
  const bot = l.w.state.started.at(-1)!;
  memory.fetch(l.w.root);
  const main = memory.id(l.w.root, "origin/main");
  assert.match(bot.prompt, /are merged now/);
  assert.ok(bot.prompt.includes("--onto " + main));
  assert.equal(l.pushed(), 0);
  memory.reset(two.path, main);
  await two.write({ "one.ts": "both", "two.ts": "two" }, "Second");
  l.w.end(l.w.agent(bot.requestId));
  await l.look();
  await l.look();
  assert.match(await two.where(), /^ready/);
  assert.deepEqual([l.pushed(), l.there(branchOf(s))], [1, two.head()]);
  assert.deepEqual(l.hub.bases, ["72 main"]);
  assert.deepEqual(l.early(two.id).end!.conflicts, ["one.ts"]);
});

test("A conflict that the bot does not solve needs the owner, and Resume asks again", async (t) => {
  const s = await ready(t, { conflicts: conflictBot }, rivals);
  const o = await opened(s);
  const { l, two } = o;
  await grows(o);
  await l.look();
  const { requestId } = l.w.state.started.at(-1)!;
  l.w.end(l.w.agent(requestId));
  await l.look();
  assert.equal(
    await two.where(),
    "stopped update The branch of this task does not have the latest code of #71 yet. Read the answer of its agent, then choose Resume.",
  );
  const { length } = l.w.state.started;
  await resume({ ...o, start: "" });
  await l.look();
  assert.equal(l.w.state.started.length, length + 1);
  assert.equal(l.pushed(), 0);
});

test("Without a bot for conflicts, the owner gets the files and the command", async (t) => {
  const o = await opened(await ready(t, {}, rivals));
  const { l, two } = o;
  const commit = await grows(o);
  await l.look();
  assert.match(
    await two.where(),
    /^stopped update The code of #71 conflicts with this work in one\.ts, and nobody.*`git rebase [^`]+`/,
  );
  memory.reset(two.path, commit);
  await two.write({ "one.ts": "both", "two.ts": "two" }, "Second");
  await resume({ ...o, start: "" });
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  assert.equal(l.pushed(), 1);
});
