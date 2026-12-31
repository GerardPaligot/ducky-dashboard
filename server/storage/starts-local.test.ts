import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { findingDays, fixesPath, reviewPath } from "../../shared/local.ts";
import {
  ask,
  checking,
  merge,
  reportOf,
  row,
  verdictOf,
} from "../final.fixture.ts";
import {
  found,
  inFix,
  inReview,
  local,
  type Local,
  slow,
} from "../local.fixture.ts";
import { reasonOf, uuid, type World } from "../workflows.fixture.ts";
import { backupFolder, backUp, restore } from "./backups.ts";

const copy = "copy.sqlite";

const goBack = (l: Local, before = () => {}, tried = false) =>
  l.restart(() => {
    before();
    restore(l.dbPath, copy, { tried });
  });

const starts = ({ state }: Local) => [state.started.length, state.sent.length];

async function check(l: Local) {
  await l.observe();
  await l.observe();
}

const resume = async (l: Local) => {
  const { id } = await l.task();
  const { status } = await l.post("workflows", { type: "resume", id });
  assert.equal(status, 200);
};

// The owner looked, so the planned agents go on too.
const goOn = async (l: Local) => {
  await l.post("plans", { type: "pause", paused: false });
  await resume(l);
  await check(l);
};

const list = [found("The list is empty.")];

test("After a restore, a task that is reviewed in Ducky starts nothing before Resume", async (t) => {
  const l = await local(t);
  // Each step that can start, from the copy just before it.
  const step = async (act: () => unknown, count: number[], at: string) => {
    await act();
    backUp(l.dbPath, copy);
    const before = starts(l);
    await goBack(l);
    await check(l);
    assert.deepEqual(starts(l), before);
    assert.match(await reasonOf(l), /^Ducky was restored from a copy/);
    await goOn(l);
    assert.deepEqual([...starts(l), await l.at()], [...count, at]);
  };
  await step(
    () => {
      l.change();
      l.end(l.author);
    },
    [1, 1],
    "waiting commit",
  );
  await step(
    () => l.says("Ready for review: " + l.commit()),
    [2, 1],
    "waiting review",
  );
  await step(() => l.reviews(list), [2, 2], "waiting fix");
  await step(() => l.fixes(), [2, 3], "waiting open");
});

for (const tried of [false, true])
  test(`What started since the copy never starts again${tried ? ", also after an update that failed" : ""}`, async (t) => {
    const l = await local(t);
    // The steps so far, after the copy.
    const acts = [
      l.writes,
      l.commits,
      () => l.reviews(list),
      l.observe,
      () => l.fixes(),
      l.observe,
    ];
    backUp(l.dbPath, copy);
    for (const act of acts) await act();
    assert.deepEqual([...starts(l), await l.at()], [2, 3, "waiting open"]);
    await goBack(l, undefined, tried);
    await check(l);
    if ((await l.task()).state.kind === "stopped") await goOn(l);
    assert.deepEqual([...starts(l), await l.at()], [2, 3, "waiting open"]);
    // What the agents sent since the copy counts too.
    assert.equal((await l.findings())[0].answer!.kind, "fixed");
    await l.opens();
    assert.equal(await l.at(), "ready");
  });

test("An agent whose key is not in the copy cannot answer, and the owner sends it again", async (t) => {
  const l = await inReview(t);
  await l.reviews(list);
  backUp(l.dbPath, copy);
  await l.observe();
  assert.deepEqual(starts(l), [2, 2]);
  await goBack(l);
  await check(l);
  assert.equal((await l.reads(l.fixKey(), fixesPath)).status, 401);
  l.end(l.author);
  await check(l);
  assert.equal((await l.task()).local!.unanswered, true);
  assert.equal((await l.goOn("resend")).status, 200);
  await check(l);
  assert.deepEqual(starts(l), [2, 3]);
  await l.fixes();
  await check(l);
  assert.deepEqual([...starts(l), await l.at()], [2, 4, "waiting open"]);
});

test("A reviewer that started again since the copy is known after a restore", async (t) => {
  const l = await inReview(t, { settings: { review: [uuid(2), uuid(5)] } });
  await l.reviews(list);
  l.end(l.agent(l.reviewers[1].requestId));
  await l.observe();
  assert.match(await reasonOf(l), /^Bot 5: It ended without a review/);
  backUp(l.dbPath, copy);
  await resume(l);
  await l.observe();
  assert.deepEqual(starts(l), [4, 1]);
  await l.reviews([], 1);
  await goBack(l);
  await check(l);
  assert.deepEqual(starts(l), [4, 1]);
  await goOn(l);
  assert.deepEqual(starts(l), [4, 2]);
  assert.equal((await l.panel()).reviews.length, 2);
});

test("A restore before the first message still takes the review of who works, and sends all of it once", async (t) => {
  const l = await inReview(t, slow());
  await l.reviews(list);
  backUp(l.dbPath, copy);
  await goBack(l);
  await check(l);
  assert.equal(await l.at(), "stopped review");
  assert.match(await reasonOf(l), /^Ducky was restored from a copy/);
  assert.deepEqual(starts(l), [3, 1]);
  await l.reviews([found("It is slow.")], 1);
  await goOn(l);
  assert.deepEqual([...starts(l), await l.at()], [3, 2, "waiting fix"]);
  const { body } = await l.reads(l.fixKey(), fixesPath);
  assert.equal(body.findings.length, 2);
});

test("The texts of a task that ended before a restore go away too", async (t) => {
  const l = await inFix(t);
  backUp(l.dbPath, copy);
  await l.fixes({ "The list is empty.": "It is never empty." });
  await l.observe();
  await l.opens();
  l.state.pullState = "MERGED";
  l.state.listed = true;
  await l.observe();
  await goBack(l);
  await check(l);
  assert.equal((await l.task()).dismissed, true);
  const day = 24 * 60;
  l.pass((findingDays - 1) * day);
  await l.observe();
  assert.equal((await l.findings())[0].text, "The list is empty.");
  l.pass(2 * day);
  await l.observe();
  assert.equal((await l.findings())[0].text, undefined);
});

test("Without the replaced database, Resume starts the reviewers that end without a review", async (t) => {
  const l = await local(t);
  await l.writes();
  backUp(l.dbPath, copy);
  await l.commits();
  const [{ requestId }] = l.reviewers;
  await goBack(l, () => rmSync(l.dbPath));
  await check(l);
  assert.match(await reasonOf(l), /“Review it”/);
  // Two reviewers never read for the same step.
  await goOn(l);
  assert.equal(await l.at(), "stopped review");
  assert.deepEqual(starts(l), [2, 1]);
  // It has no key any more, so it ends without a review.
  l.end(l.agent(requestId));
  await goOn(l);
  assert.deepEqual([...starts(l), await l.at()], [3, 1, "waiting review"]);
  await l.reviews(list);
  await check(l);
  assert.equal(await l.at(), "waiting fix");
});

test("Without the replaced database, a task in Ducky names what it cannot tell", async (t) => {
  const l = await inFix(t);
  backUp(l.dbPath, copy);
  await l.fixes();
  await goBack(l, () => rmSync(l.dbPath));
  await check(l);
  assert.deepEqual(starts(l), [2, 2]);
  assert.match(
    await reasonOf(l),
    /“Open the pull request”, “Fix the findings”/,
  );
  // Its answers are gone, so the owner decides.
  await goOn(l);
  assert.equal(await l.at(), "waiting fix");
  assert.equal((await l.task()).local!.unanswered, true);
  assert.deepEqual(starts(l), [2, 2]);
});

test("A restore takes the reports that came since the copy, and needs no new format", async (t) => {
  const l = await inReview(t);
  const version = () => {
    const db = new DatabaseSync(l.dbPath, { readOnly: true });
    const { user_version } = db.prepare("PRAGMA user_version").get()!;
    db.close();
    return user_version;
  };
  const before = version();
  backUp(l.dbPath, copy);
  const { commit } = (await l.reads()).body;
  const report = reportOf(commit);
  const key = await l.reviewKey();
  const sent = { findings: list, report };
  assert.equal((await ask(l, sent, key, reviewPath)).status, 200);
  assert.equal(version(), before);
  await goBack(l);
  await check(l);
  const { reports } = await l.panel();
  assert.deepEqual(
    reports.map((r) => [r.commit, r.checked]),
    [[commit, report.checked]],
  );
});

// The list of a final check that came after the copy, and what the page has of it after a
// restore of that copy.
async function listAfter(w: World, id: string, prepare = () => {}) {
  backUp(w.dbPath, copy);
  prepare();
  const list = [row(1), row(2, { state: "not checked", why: "No phone." })];
  const sent = { ...verdictOf(w, merge), proof: list };
  assert.equal((await ask(w, sent)).status, 200);
  const workflow = { ...(await w.read()).workflows!.saved[0], on: false };
  await w.post("workflows", { type: "save", workflow });
  await w.restart(() => restore(w.dbPath, copy, {}));
  const { body, status } = await w.get(`workflows/${id}/findings`);
  assert.equal(status, 200);
  // Ducky could read the replaced database.
  assert.equal((await w.read()).workflows!.saved[0].on, false);
  return body.proof?.rows.map((r: { state: string }) => r.state);
}

test("A restore takes the list of the last final check", async (t) => {
  const w = await checking(t);
  assert.deepEqual(await listAfter(w, w.request.requestId), [
    "works",
    "not checked",
  ]);
});

test("A restore works with a copy from before the lists", async (t) => {
  const w = await checking(t);
  const drop = () => {
    const db = new DatabaseSync(join(backupFolder(w.dbPath), copy));
    db.exec("DROP TABLE checkProofs");
    db.close();
  };
  assert.equal(await listAfter(w, w.request.requestId, drop), undefined);
});
