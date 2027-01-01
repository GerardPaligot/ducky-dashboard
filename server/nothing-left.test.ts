import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type Block } from "../shared/schema/blocks.ts";
import { type Check, type CheckEvent } from "../shared/schema/checks.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { talkPath } from "../shared/talks.ts";
import { checkAgain } from "./blocks.ts";
import { decideFinal, type FinalFacts } from "./final.ts";
import {
  answer,
  ask,
  back,
  checkers,
  checking,
  lastState,
  merge,
  pushes,
  verdictOf,
} from "./final.fixture.ts";
import {
  answer as answerBlocked,
  ask as askBlocked,
  asks,
  go,
  looking,
  looks,
  planned,
  sentBack,
  setAnswerer,
  type Planned,
} from "./unblock.fixture.ts";
import { lead } from "./workflows.fixture.ts";

const sent = ({ w, author }: Planned) =>
  w.state.sent.filter((s) => s.id === author).map((s) => s.prompt);

const description = {
  ...{ ...back, newCommit: false },
  reason: "The description names another file.",
};

test("Work that needs no commit has a new check of the same commit", async (t) => {
  const w = await checking(t);
  const { status, body } = await ask(w, {
    ...verdictOf(w, back),
    newCommit: undefined,
  });
  assert.equal(status, 400);
  assert.match(JSON.stringify(body.problems), /newCommit/);
  await answer(w, description);
  await w.observe();
  assert.match(
    w.state.sent[0].prompt,
    /push nothing, not even an empty commit.*\nThe final check says:\n> The description names another file\./,
  );
  // The permission is in the prompt that the owner approved, not in what the check says.
  assert.match(
    w.state.sent[0].prompt,
    /that no new commit is expected, do this update without a push\. It is then also permission to change the title/,
  );
  await w.observe();
  assert.equal(checkers(w).length, 1);
  w.end(w.agent(w.request.requestId));
  w.pass(3);
  await w.restart();
  await Promise.all([w.observe(), w.observe()]);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.match(
    checkers(w)[1].prompt,
    /Read the description of the pull request and every comment again now/,
  );
  const [first, second] = (await w.run()).checks!;
  assert.equal(second.head, first.head);
  assert.deepEqual(
    first.events.map((e) => [e.kind, "unchanged" in e && e.unchanged]),
    [
      ["sent", false],
      ["outdated", true],
    ],
  );
  const read = (await ask(w)).body.earlierAnswers.at(-1);
  assert.equal(read.newCommitExpected, false);
  assert.match(read.then.at(-1).reason, /changed no code/);
  assert.equal(w.state.sent.length, 1);
  assert.ok(!(await w.news()).includes("workflow-asks"));
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("A commit that nobody expected still waits for CI and its own check", async (t) => {
  const w = await checking(t);
  await answer(w, description);
  await w.observe();
  pushes(w);
  w.pull({ ci: "pending" });
  w.end(w.agent(w.request.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  w.pull({ ci: "passed" });
  await w.observe();
  assert.equal(checkers(w).length, 2);
  const [first, second] = (await w.run()).checks!;
  assert.notEqual(second.head, first.head);
  assert.doesNotMatch(checkers(w)[1].prompt, /changed no code/);
});

test("An agent that fails did not do what needs no commit", async (t) => {
  const w = await checking(t, { by: "you" });
  await answer(w, description);
  await w.observe();
  w.end(w.agent(w.request.requestId), { status: "failed" });
  w.pass(3);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  assert.match(await lastState(w), /^asks: .*pushed nothing/);
});

// The author got the work back, ended without a commit, and the Chief of Staff looks.
async function leftNothing(t: TestContext) {
  const l = await planned(t, { settings: { final: lead } });
  const w = await sentBack(l);
  await answer(w, { ...back, reason: "A message is missing." });
  await l.look();
  assert.match(sent(l).at(-1)!, /A new commit is expected\./);
  l.stops("It is there already.");
  w.pass(3);
  await l.look();
  assert.equal(looks(w).length, 1, JSON.stringify(await l.at()));
  return l;
}

const nothingLeft = { nothingLeft: "The message was there already." };

test("The Chief of Staff can start a new final check instead of an answer", async (t) => {
  const l = await leftNothing(t);
  const { w } = l;
  const before = sent(l).length;
  assert.ok((await askBlocked(w)).body.how.nothingLeft);
  const wrong = await askBlocked(w, { nothingLeft: "" });
  assert.equal(wrong.status, 400);
  assert.ok(wrong.body.how.nothingLeft);
  assert.equal((await askBlocked(w, nothingLeft)).status, 200);
  // The same once more after a lost response, and another one.
  assert.equal((await askBlocked(w, nothingLeft)).status, 200);
  assert.equal((await askBlocked(w, go)).status, 409);
  w.end(w.agent(looks(w)[0].requestId));
  await w.restart();
  await l.look();
  await l.look();
  assert.equal(sent(l).length, before);
  assert.equal(checkers(w).length, 2);
  const { blocks, checks } = await l.task();
  assert.equal(checks![1].head, checks![0].head);
  assert.equal(blocks![0].nothingLeft!.reason, nothingLeft.nothingLeft);
  assert.equal(blocks![0].events.length, 1);
  assert.ok(!(await w.news()).includes("workflow-asks"));
});

test("Only an agent that got the work back can have nothing left to do", async (t) => {
  const l = await looking(t);
  assert.equal((await askBlocked(l.w)).body.how.nothingLeft, undefined);
  assert.equal((await askBlocked(l.w, nothingLeft)).status, 409);
  await answerBlocked(l.w, asks);
  await l.look();
  const block = (await l.block())!.id;
  const request = { type: "nothingLeft", id: l.id, block };
  assert.equal((await l.w.post("workflows", request)).status, 409);
});

test("The owner starts a new final check beside the message to the agent", async (t) => {
  const l = await leftNothing(t);
  const { w } = l;
  await answerBlocked(w, asks);
  await l.look();
  const before = sent(l).length;
  const block = (await l.block())!.id;
  const request = { type: "nothingLeft", id: l.id, block };
  await l.ok("workflows", request);
  assert.equal((await w.post("workflows", request)).status, 409);
  await l.look();
  assert.equal(sent(l).length, before);
  assert.equal(checkers(w).length, 2);
  const last = (await l.task()).checks![0].events.at(-1)!;
  assert.deepEqual([last.kind, "unchanged" in last], ["again", true]);
});

test("The answer of the owner gives no new tries for the same reason and commit", async (t) => {
  const l = await leftNothing(t);
  const { w } = l;
  await answerBlocked(w, asks);
  await l.look();
  assert.equal(await l.reply(), 200);
  await l.look();
  l.stops("Nothing is left.");
  w.pass(3);
  await l.look();
  await l.look();
  assert.equal(looks(w).length, 1);
  assert.equal((await l.task()).state.kind, "ready");
  assert.match(await lastState(w), /^asks: .*pushed nothing/);
});

test("The owner starts a new final check there when a blocked agent has nothing left to do", async (t) => {
  const w = await checking(t, { by: "you" });
  await setAnswerer(w, "lead");
  const author = w.agent(w.request.requestId);
  await answer(w, back);
  await w.observe();
  w.state.answers[author] = "It is there already.";
  w.end(author);
  w.pass(3);
  await w.observe();
  await answerBlocked(w, {
    ...{ answer: "ask", because: "scope", question: "Is it there?" },
    ...{ message: "Look again.", reason: "The task names two." },
  });
  await w.observe();
  const before = w.state.sent.filter((s) => s.id === author).length;
  const message = "It is in the second file.";
  const agent = w.talk();
  const key = /Bearer ([\w-]{43})"/.exec(w.state.asked.at(-1)!.prompt)![1];
  const action = { do: "check", once: "check-1", message };
  const done = await ask(w, action, key, talkPath);
  w.end(agent);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.equal(w.state.sent.filter((s) => s.id === author).length, before);
  const earlier = (await ask(w)).body.earlierAnswers.at(-1);
  assert.equal(earlier.then.at(-1).askedInTheConversation, message);
});

const at = "2026-03-10T10:00:00.000Z";
const head = "a".repeat(40);
const requestId = "00000000-0000-4000-8000-000000000001";
const sentTo = { kind: "sent", at, to: "author", requestId } as const;
const checkOf = (...events: CheckEvent[]): Check => ({
  ...{ requestId, head, base: "main", at, events },
  answer: {
    ...{ kind: "back", at, reason: "The description.", to: "findings" },
    newCommit: false,
  },
});
const runOf = (...checks: Check[]) =>
  ({ checks, next: {}, state: { kind: "waiting", step: "final" } }) as Run;

test("Only the words of a check about a pull request need no commit", () => {
  const done = { kind: "done", rested: true } as const;
  const next = (run: Run, more: Partial<FinalFacts> = {}) => {
    const step = decideFinal(run, {
      ...{ now: Date.parse(at), turn: done, code: done, seenAt: 0 },
      ...{ merges: false, pull: { number: 7, head, into: "main" }, ...more },
    });
    return step.kind === "note" && step.event;
  };
  const kind = (...given: Parameters<typeof next>) => {
    const event = next(...given);
    return event && event.kind;
  };
  const own = { ...sentTo, text: "Change the code." };
  assert.equal(kind(runOf(checkOf(sentTo))), "outdated");
  assert.equal(kind(runOf(checkOf(own))), "asked");
  assert.equal(kind(runOf(checkOf(sentTo)), { stays: true }), "asked");
  // The owner did not ask for the check that follows another review.
  const merges = checkOf();
  merges.answer = { kind: "merge", at, reason: "It is done." };
  const newer = next(runOf(merges), { newer: true });
  assert.deepEqual(newer, {
    kind: "again",
    newer: true,
    at: "2026-03-10T10:00:00.000Z",
  });
  const unchanged = checkOf({ kind: "outdated", at, unchanged: true });
  const six = Array.from({ length: 6 }, () => unchanged);
  const asked = next(runOf(...six));
  assert.match(asked && "reason" in asked ? asked.reason! : "", /missing/);
});

test("The owner who starts a new check also goes on after a restore", () => {
  const block: Block = {
    ...{ id: requestId, step: "final", agentId: "one", updatedAt: at, at },
    ...{ said: "", why: "It stopped.", events: [] },
  };
  const run: Run = {
    ...runOf(checkOf(sentTo)),
    ...{ blocks: [block], restored: true, unsure: ["final", "open"] },
  };
  const more: Partial<Run>[] = [];
  const stores = {
    designs: { ofWork: () => undefined },
    workflows: {
      run: () => run,
      changeBlock: (_: string, __: Block, ___: Block, value: Partial<Run>) =>
        !!more.push(value),
    },
  } as unknown as Parameters<typeof checkAgain>[0];
  checkAgain(stores, requestId, block, "you");
  checkAgain(stores, requestId, block, "lead");
  assert.ok("restored" in more[0] && !more[0].restored);
  assert.deepEqual(more[0].unsure, ["open"]);
  assert.ok(!("restored" in more[1]) && !("unsure" in more[1]));
});
