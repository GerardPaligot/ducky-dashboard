import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type SentReport, type TriedBugs } from "../shared/schema/reports.ts";
import {
  answer,
  ask,
  checkers,
  mergeable,
  proof,
  reportOf,
  sendsReport,
  setMerger,
} from "./final.fixture.ts";
import {
  automatic,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// What Ducky does with the report of a check of the tests. `reports.test.ts` has the others.
const [tester, checker] = [uuid(2), uuid(5)];

const uses = { [checker]: "test-checker" as const };

// A workflow with two Testers, whose review started.
async function testing(t: TestContext) {
  const w = await world(t, { ...automatic, review: [tester], final: lead });
  for (const bot of w.bots)
    if ([tester, checker].includes(bot.id))
      Object.assign(bot, { kind: "tester", comments: true });
  await w.post("bots", { type: "save", bots: w.bots });
  Object.assign(w.workflow, { review: [tester, checker], uses });
  await w.post("workflows", { type: "save", workflow: w.workflow });
  await setMerger(w, "you");
  const request = await w.reviewing(mergeable);
  const [first, second] = request.workflow!.review!;
  const prompt = w.state.started.find(
    (s) => s.requestId === second.requestId,
  )!.prompt;
  const head = w.state.pull!.headRefOid;
  const sends = (bugs?: TriedBugs, more: Partial<SentReport> = {}) =>
    sendsReport(w, prompt, reportOf(head, { findings: [], bugs, ...more }));
  const shown = async () =>
    (await w.run()).reports!.find((r) => r.id === second.requestId)!;
  return { first, prompt, second, sends, shown, w };
}

// The reviewers end, and the final check starts.
async function checking(w: World, reviewers: { requestId: string }[]) {
  for (const { requestId } of reviewers) w.end(w.agent(requestId));
  for (const _ of [1, 2, 3]) {
    w.pass(3);
    await w.observe();
  }
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
}

const bug = (about: string, caughtBy?: string) => ({ about, caughtBy });

const bugs: TriedBugs = {
  tried: [
    bug("The limit counts one more", "A full list refuses another entry"),
    bug("The error is ignored"),
  ],
  notTried: 1,
};

const failed = {
  ...{
    what: "The tests of the change",
    why: "Two already fail without a bug.",
  },
};

test("Both uses of the Tester work in one workflow, and each has its own report", async (t) => {
  const { first, prompt, second, w } = await testing(t);
  assert.deepEqual([first.profile, second.profile], ["tester", "test-checker"]);
  assert.match(prompt, /small bugs[\s\S]*"bugs":\{"tried"/);
  const other = w.state.started.find((s) => s.requestId === first.requestId)!;
  assert.match(other.prompt, /criterion/);
  assert.doesNotMatch(other.prompt, /small bugs|"bugs"/);
  // They run the project, so none works where the author does.
  const { assignments = [] } = await w.read();
  for (const { requestId } of [first, second])
    assert.equal(
      assignments.find((a) => a.requestId === requestId)!.worktreeId,
      undefined,
    );
});

test("The task shows how many bugs were caught, and the final check gets the list", async (t) => {
  const { first, second, sends, shown, w } = await testing(t);
  assert.equal((await sends(bugs)).status, 200);
  const row = await shown();
  assert.deepEqual(row.tests, { caught: 1, of: 2, notTried: 1 });
  assert.equal(row.state, "partly");
  assert.ok(!("bugs" in row));
  const { body } = await w.get(`workflows/${(await w.run()).id}/findings`);
  const found = body.reports.find(
    (r: { id: string }) => r.id === second.requestId,
  );
  assert.deepEqual(found.bugs, JSON.parse(JSON.stringify(bugs.tried)));
  await checking(w, [first, second]);
  const { reports } = (await ask(w)).body;
  const { report } = reports.find(
    (r: { does: string }) => r.does === "Check the tests",
  );
  assert.equal(report.tests, "1 of 2 bugs caught, 1 not tried");
  assert.equal(report.bugs.length, 2);
});

// The final check asks this bot for a proof.
async function proving(t: TestContext) {
  const { first, second, sends, w } = await testing(t);
  assert.equal((await sends(bugs)).status, 200);
  await checking(w, [first, second]);
  await answer(w, { ...proof, reviewer: second.requestId });
  await w.observe();
  const { prompt, requestId } = w.state.started.at(-1)!;
  assert.match(prompt, /Leave `bugs` out only[\s\S]*Check only these points/);
  const head = w.state.pull!.headRefOid;
  const own = (r: { id: string }) => r.id === requestId;
  return {
    proves: (given: TriedBugs, more: Partial<SentReport> = {}) =>
      sendsReport(
        w,
        prompt,
        reportOf(head, { findings: [], bugs: given, ...more }),
      ),
    shown: async () => (await w.run()).reports!.find(own)!,
    texts: async () =>
      (
        await w.get(`workflows/${(await w.run()).id}/findings`)
      ).body.reports.find(own),
  };
}

test("A proof for the final check can need no bug", async (t) => {
  const { proves, shown } = await proving(t);
  assert.equal((await proves({ tried: [], notTried: 0 })).status, 200);
  const { state, tests } = await shown();
  assert.deepEqual([state, tests], ["checked", undefined]);
});

test("A proof for the final check keeps the bugs that it has", async (t) => {
  const { proves, shown, texts } = await proving(t);
  assert.equal((await proves({ ...bugs, notTried: 0 })).status, 200);
  const { state, tests } = await shown();
  assert.deepEqual(
    [state, tests],
    ["checked", { caught: 1, of: 2, notTried: 0 }],
  );
  assert.equal((await texts()).bugs.length, 2);
});

test("A proof for the final check without the time for a bug says why", async (t) => {
  const { proves, shown } = await proving(t);
  const untried = { tried: [], notTried: 3 };
  const refused = await proves(untried);
  assert.equal(refused.status, 400);
  assert.equal(refused.body.problems[0].at, "report.bugs");
  const notChecked = [{ what: "The bugs", why: "No time was left." }];
  assert.equal((await proves(untried, { notChecked })).status, 200);
  const { state, tests } = await shown();
  assert.deepEqual([state, tests?.notTried], ["unchecked", 3]);
});

test("Tests that fail before any bug never look as if they were checked", async (t) => {
  const { sends, shown } = await testing(t);
  const none = { tried: [], notTried: 0 };
  // Nothing says why, so Ducky does not guess.
  const silent = await sends(none);
  assert.equal(silent.status, 400);
  assert.equal(silent.body.problems[0].at, "report.bugs");
  // Nor can it be both.
  const both = { ...none, nothingToBreak: true as const };
  assert.equal((await sends(both, { notChecked: [failed] })).status, 400);
  assert.equal((await sends(none, { notChecked: [failed] })).status, 200);
  const { state, tests } = await shown();
  assert.deepEqual([state, tests?.of], ["unchecked", 0]);
});

test("A change that no bug can break is a good answer", async (t) => {
  const { sends, shown } = await testing(t);
  const none = { tried: [], notTried: 0, nothingToBreak: true as const };
  assert.equal((await sends(none)).status, 200);
  const { state, tests } = await shown();
  assert.deepEqual([state, tests?.of], ["checked", 0]);
});

test("Ducky refuses a check without its bugs, and one with a path of this computer", async (t) => {
  const { sends } = await testing(t);
  const why = async (...given: Parameters<typeof sends>) => {
    const { body, status } = await sends(...given);
    assert.equal(status, 400);
    return body.problems?.[0].at;
  };
  assert.equal(await why(undefined), "report.bugs");
  const path = "In /Users/sample/a";
  assert.equal(
    await why({ tried: [bug(path)], notTried: 0 }),
    "report.bugs.tried.0.about",
  );
  assert.equal(
    await why({ tried: [bug("A limit", path)], notTried: 0 }),
    "report.bugs.tried.0.caughtBy",
  );
  await why({ tried: Array(11).fill(bug("A limit")), notTried: 0 });
});
