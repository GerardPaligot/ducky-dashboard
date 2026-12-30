import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { chosen, lateKey, sendName } from "./branches.fixture.ts";
import {
  opened,
  ready,
  stackWorld,
  mergeFirst,
} from "./early-stacks.fixture.ts";
import { pair, waits } from "./early.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { after, step } from "./roadmaps.fixture.ts";
import { formatOf, stacked as stackedFormat } from "./storage/format.ts";

test("The pull request opens on the branch below, and is linked once", async (t) => {
  const s = await ready(t);
  const { l, one, two } = s;
  // The one below has no pull request yet.
  assert.equal(await two.where(), waits);
  const lower = await l.opens(1);
  l.w.end(one.author);
  await l.look();
  assert.equal(await two.where(), "waiting open");
  const { prompt } = l.w.state.sent.at(-1)!;
  assert.ok(prompt.includes(`against \`${lower.branch}\`, ready`));
  assert.match(prompt, /alone: `Merge #71 first\.`/);
  assert.match(prompt, /push to the default branch `main`/);
  const upper = await l.opens(2, { base: lower.branch });
  l.w.end(two.author);
  await l.look();
  assert.equal(await two.where(), mergeFirst);
  const { stack } = await two.shown();
  assert.equal(stack!.number, 71);
  assert.ok(!stack!.behind && !stack!.unlinked);
  await l.look();
  assert.deepEqual([l.hub.stack, l.hub.links], [[71, 72], 1]);
  // Nothing was pushed or changed there.
  assert.deepEqual([l.pushed(), l.hub.bases], [0, []]);
  assert.equal(l.there(upper.branch), two.head());
});

test("The branch gets a name once its pull request can open on the one below", async (t) => {
  const { l, one, two } = await ready(t);
  const request = { requestId: two.id } as Parameters<typeof lateKey>[2];
  const ask = async () =>
    (await sendName(l.w, lateKey(t, l.w, request), { name: chosen })).status;
  assert.equal(await ask(), 409);
  await l.opens(1);
  l.w.end(one.author);
  await l.look();
  assert.equal(await two.where(), "waiting open");
  assert.equal(await ask(), 200);
});

test("Only a task with the second choice needs a newer release", async (t) => {
  const l = await stackWorld(t);
  const format = () => {
    const db = new DatabaseSync(l.w.dbPath, { readOnly: true });
    try {
      return formatOf(db);
    } finally {
      db.close();
    }
  };
  await l.run(pair());
  // The choice alone changes nothing that an older release reads.
  assert.ok(format() < stackedFormat);
  await l.code(1, { "one.ts": "one" });
  await l.task(2);
  assert.equal(format(), stackedFormat);
});

test("With the first choice, the pull request still waits for the merge", async (t) => {
  const l = await stackWorld(t);
  await l.choose(false);
  await l.run(pair());
  const one = await l.code(1, { "one.ts": "one" });
  await one.approved();
  const two = await l.task(2);
  // A task keeps the choice that it started with.
  await l.choose(true);
  await two.write({ "two.ts": "two" }, "Second");
  await two.ready();
  await l.look();
  await two.approved();
  await l.opens(1);
  l.w.end(one.author);
  await l.look();
  assert.equal(await two.where(), waits);
  assert.equal(l.early(two.id).opens, undefined);
});

test("A task keeps the second choice after the setting changed", async (t) => {
  const s = await ready(t);
  await s.l.choose(false);
  const { two } = await opened(s);
  assert.equal(await two.where(), mergeFirst);
});

test("A link that fails leaves the pull requests open, and the page says it", async (t) => {
  const s = await ready(t);
  const { l, two } = s;
  l.hub.refuses = "now";
  await opened(s);
  for (let i = 0; i < 4; i++) await l.look();
  assert.equal(l.hub.links, 3);
  assert.equal(await two.where(), mergeFirst);
  assert.equal(
    (await two.shown()).stack!.unlinked,
    "GitHub did not put them in one stack.",
  );
});

test("With a new rule for signatures, the pull request waits for the merge", async (t) => {
  const s = await ready(t);
  s.l.hub.signed = true;
  await s.l.opens(1);
  s.l.w.end(s.one.author);
  await s.l.look();
  assert.equal(await s.two.where(), waits);
});

test("Two pull requests that are one stack already are not linked again", async (t) => {
  const s = await ready(t);
  s.l.hub.stack = [71, 72];
  await opened(s);
  await s.l.look();
  assert.equal(await s.two.where(), mergeFirst);
  assert.equal(s.l.hub.links, 0);
  assert.equal(s.l.early(s.two.id).stack!.link!.done, true);
});

test("A link that GitHub refuses is not tried again", async (t) => {
  const s = await ready(t);
  s.l.hub.refuses = "never";
  await opened(s);
  await s.l.look();
  assert.equal(s.l.hub.links, 1);
});

test("With two tasks below, it opens once one is left and has the code of the other", async (t) => {
  const l = await stackWorld(t);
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
  await l.opens(1);
  const second = await l.opens(2);
  for (const { author } of [one, two]) l.w.end(author);
  await l.look();
  assert.equal(
    await three.where(),
    "waiting update Its code is ready. It opens its pull request when only one of “Issue 1” and “Issue 2” is not merged.",
  );
  await l.land(1);
  await l.look();
  // The one that is left does not have the merged code of the other yet.
  assert.match(await three.where(), /waits for the merge of “Issue 2”\.$/);
  memory.fetch(l.w.root);
  memory.join(two.path, "origin/main");
  l.publish(second.branch);
  await l.look();
  assert.equal(await three.where(), "waiting open");
  const { prompt } = l.w.state.sent.at(-1)!;
  assert.ok(prompt.includes(`against \`${second.branch}\``));
  assert.deepEqual(
    (await memory.git.statusSince(l.w.root, two.head(), three.head())).map(
      (f) => f.path,
    ),
    ["three.ts"],
  );
});

test("The owner opens it with Open PR, on the right branch", async (t) => {
  const s = await ready(t, { openPR: false });
  const { l, one, two } = s;
  const held = async () =>
    (await l.w.read()).agents.find((a) => a.id === two.author)?.unsent;
  assert.match((await held())!.blocked!, /is not merged yet/);
  const lower = await l.opens(1);
  l.w.end(one.author);
  await l.look();
  assert.equal(await two.where(), "waiting open Choose Open PR.");
  const unsent = (await held())!;
  assert.deepEqual(unsent.below, { number: 71, branch: lower.branch });
  assert.deepEqual([unsent.base, unsent.files], ["main", 1]);
  assert.equal(unsent.blocked, undefined);
  // Nothing opens on the branch of a closed one.
  const below = l.pulls.find((p) => p.number === 71)!;
  below.state = "CLOSED";
  await l.look();
  assert.match((await held())!.blocked!, /is not merged yet/);
  below.state = "OPEN";
  await l.look();
  assert.equal((await held())!.blocked, undefined);
  // Another base in GitHub is corrected.
  await l.opens(2);
  l.w.end(two.author);
  await l.look();
  assert.deepEqual(l.hub.bases, ["72 " + lower.branch]);
  await l.look();
  assert.equal(await two.where(), mergeFirst);
});
