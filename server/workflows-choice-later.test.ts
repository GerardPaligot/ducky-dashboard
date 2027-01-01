import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { results } from "../shared/schema/results.ts";
import {
  answers,
  asked,
  askedAbout,
  because,
  choicesOf,
  choosing,
  factsOf,
  files,
  first,
  opened,
  pause,
  questions,
  reply,
  rests,
  second,
  shown,
  started,
  stored,
  third,
} from "./choices.fixture.ts";
import { aloneWorld } from "./alone.fixture.ts";
import { earlyWorld, pair } from "./early.fixture.ts";
import {
  answer,
  ask,
  checkers,
  mergeable,
  proof,
  pushes,
  verdictOf,
} from "./final.fixture.ts";
import { found, local, setPlace } from "./local.fixture.ts";
import {
  byHand,
  lead,
  review,
  thread,
  uuid,
  type World,
} from "./workflows.fixture.ts";
import { guarded } from "./guarded.fixture.ts";

const reviewer = (place: number, w: World, { workflow, requestId }: Sent) =>
  w.post("workflows", {
    ...{ type: "review", id: requestId },
    requestId: workflow!.review![place].requestId,
  });

type Sent = Awaited<ReturnType<typeof asked>>;

// Only the first reviewer reviewed. It had a finding, and a commit with these files fixes it.
async function fixed(
  t: TestContext,
  paths = ["src/app.ts", "src/page.css"],
  prepare?: (w: World) => Promise<void>,
) {
  const w = await choosing(t);
  await prepare?.(w);
  const request = await asked(w);
  await answers(w, ...askedAbout(w));
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  w.state.threads = [thread(501)];
  await ends(w, request);
  assert.equal(await w.at(), "waiting fix");
  w.end(w.agent(request.requestId));
  w.state.threads[0].resolved = true;
  pushes(w);
  w.state.files = files(...paths);
  w.pass(3);
  await w.observe();
  return { w, request };
}

async function ends(w: World, request: Sent, place = 0) {
  w.end(review(request, place));
  w.pass(3);
  await w.observe();
}

test("A fix with a new file asks once before the final check, and only the needed one starts", async (t) => {
  const { w, request } = await fixed(t);
  assert.equal(questions(w).length, 2);
  assert.equal(checkers(w).length, 0);
  assert.deepEqual(askedAbout(w), ["Bot 5", "Bot 6"]);
  const { state } = await w.run();
  assert.ok(state.kind === "waiting");
  assert.deepEqual(
    [state.step, state.note],
    ["final", "The Chief of Staff looks at the new files."],
  );
  await answers(w, "Bot 6");
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  assert.equal((await shown(w))[2], "skipped: lead: " + because);
  await ends(w, request, 1);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  assert.equal(questions(w).length, 2);
  // Nobody worked twice.
  assert.deepEqual(started(w, request), [0, 1]);
});

test("A fix that changes CI brings the Guardian back without a question", async (t) => {
  const paths = ["src/app.ts", ".github/workflows/ci.yml"];
  const { w, request } = await fixed(t, paths, guarded);
  assert.deepEqual(askedAbout(w), ["Bot 5", "Bot 6"]);
  await answers(w, "Bot 5", "Bot 6");
  rests(w);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 3]);
});

test("A fix without a new file asks nothing, and the final check starts", async (t) => {
  const reads = { count: 0 };
  const { w, request } = await fixed(t, ["src/app.ts"], async (w) => {
    w.state.readingFiles = async () => void reads.count++;
  });
  assert.equal(questions(w).length, 1);
  assert.equal(checkers(w).length, 1);
  assert.deepEqual(started(w, request), [0]);
  assert.equal(reads.count, 2);
  // Once for each commit, also while its final check waits for a place.
  await pause(w);
  pushes(w);
  w.end(checkers(w).at(-1)!.id);
  w.pass(3);
  for (let i = 0; i < 4; i++) await w.observe();
  assert.equal(checkers(w).length, 1);
  assert.equal(reads.count, 3);
  await w.restart();
  await w.observe();
  await pause(w, false);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.equal(reads.count, 3);
});

test("A new file during a final check asks nothing before that check ended", async (t) => {
  const { w } = await fixed(t, ["src/app.ts"]);
  assert.equal(checkers(w).length, 1);
  pushes(w);
  w.state.files = files("src/app.ts", "src/page.css");
  await w.observe();
  assert.equal(choicesOf(w).length, 1);
  w.end(w.agent(checkers(w)[0].requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(questions(w).length, 2);
});

test("After the answer “Merge”, a commit with a new file asks again", async (t) => {
  const { w, request } = await fixed(t, ["src/app.ts"]);
  await answer(w, { answer: "merge" });
  w.end(w.agent(checkers(w)[0].requestId));
  // Nothing is looked at again for the commit that it checked.
  const { readingFiles } = w.state;
  w.state.readingFiles = () => Promise.reject(Error("timed out"));
  await w.restart();
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal(choicesOf(w).length, 1);
  w.state.readingFiles = readingFiles;
  pushes(w);
  w.state.listed = true;
  w.state.files = files("src/app.ts", "src/page.css");
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(questions(w).length, 2);
  await answers(w, "Bot 6");
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("Without an answer about the new files, those left out start", async (t) => {
  const { w, request } = await fixed(t);
  w.pass(5);
  await w.observe();
  assert.match((await w.run()).choosing!.failed!, /so those left out before/);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
});

test("A restart after the answer about the new files brings the needed one back", async (t) => {
  const { w, request } = await fixed(t);
  await answers(w);
  await w.restart();
  rests(w);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
});

test("Without a final check, the task waits for the answer before it is ready", async (t) => {
  const { w, request } = await fixed(t, undefined, async (w) => {
    delete w.workflow.final;
    await w.post("workflows", { type: "save", workflow: w.workflow });
  });
  assert.equal(questions(w).length, 2);
  assert.equal(await w.at(), "waiting review");
  await answers(w, "Bot 6");
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  await ends(w, request, 1);
  assert.equal(await w.at(), "ready");
  // A later commit asks nothing.
  pushes(w);
  w.state.listed = true;
  w.state.files = files("src/other.ts");
  await w.observe();
  await w.observe();
  assert.equal(choicesOf(w).length, 2);
});

test("Finished work that stays on this Mac asks nothing about a later commit", async (t) => {
  const settings = { review: [first, second], final: lead };
  const w = await aloneWorld(t, { settings });
  await setPlace(w, { chooses: "lead" });
  delete w.workflow.final;
  await w.post("workflows", { type: "save", workflow: w.workflow });
  await w.limit({ type: "mac", running: "none" });
  const l = await w.start();
  await l.writes();
  await l.commits();
  await l.observe();
  assert.equal(questions(l).length, 1);
  await answers(l, "Bot 5");
  rests(l);
  await l.observe();
  await l.reviews();
  await l.observe();
  assert.equal((await l.run()).state.kind, "ready");
  l.change("src/other.ts");
  await l.commits();
  await l.observe();
  await l.observe();
  assert.equal((await l.run()).state.kind, "ready");
  assert.equal(choicesOf(l).length, 1);
});

test("Resume starts the reviewers in Ducky again, and leaves out the same ones", async (t) => {
  const l = await inDucky(t);
  await answers(l, "Bot 5");
  rests(l);
  await l.observe();
  l.end(l.agent(l.reviewers[0].requestId), { status: "failed" });
  await l.observe();
  assert.equal((await l.run()).state.kind, "stopped");
  const { id, state } = await l.run();
  const at = "at" in state ? state.at : undefined;
  const resumed = await l.post("workflows", { type: "resume", id, at });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await l.observe();
  await l.observe();
  const [again, left] = stored(l).next.review!;
  assert.notEqual(again.requestId, l.reviewers[0].requestId);
  assert.equal(l.state.started.at(-1)!.requestId, again.requestId);
  assert.deepEqual(stored(l).kept, [again.requestId]);
  assert.deepEqual(choicesOf(l)[0].about, [left.requestId]);
  assert.equal((await shown(l))[1], "skipped: lead: " + because);
  assert.equal(questions(l).length, 1);
});

// Until the question about a commit that only this Mac has.
async function inDucky(t: TestContext) {
  const l = await local(t, {
    settings: { review: [first, second], final: lead },
    prepare: (w) => setPlace(w, { chooses: "lead" }),
  });
  await l.limit({ type: "mac", running: "none" });
  await l.writes();
  await l.commits();
  await l.observe();
  assert.equal(questions(l).length, 1);
  return l;
}

test("The correction of an improvement ends before a reviewer that it needs starts", async (t) => {
  const w = await choosing(t);
  delete w.workflow.final;
  await w.post("workflows", { type: "save", workflow: w.workflow });
  await setPlace(w, { in: "github", chooses: "lead", corrects: "bugs" });
  const request = await asked(w);
  await answers(w, "Bot 5", "Bot 6");
  rests(w);
  await w.observe();
  const launch = request.workflow!.review![0].requestId;
  const commit = w.state.pull!.headRefOid!;
  w.state.texts = [
    {
      ...{ id: "90.1", review: 90, launch, number: 1, commit },
      ...{ at: new Date().toISOString(), kind: "improvement" },
    },
  ];
  w.state.inText = [commit];
  w.pull({ unresolved: 0 });
  await ends(w, request);
  assert.equal(await w.at(), "ready");
  const { status } = await w.post("workflows", {
    ...{ type: "improve", id: request.requestId, findings: [launch + ".1"] },
  });
  assert.equal(status, 200);
  await w.observe();
  pushes(w);
  // Nobody is asked, so both start in the same check.
  w.state.readingFiles = () => Promise.reject(Error("timed out"));
  w.end(w.agent(request.requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(questions(w).length, 1);
  assert.deepEqual(started(w, request), [0, 1, 2]);
  assert.ok(stored(w).improved!.at(-1)!.done);
});

test("In Ducky, a fix with a new file asks before the final check too", async (t) => {
  const l = await inDucky(t);
  assert.deepEqual(
    factsOf(l).files.map((f) => f.path),
    ["src/app.ts"],
  );
  await answers(l, "Bot 5");
  rests(l);
  await l.observe();
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  l.change("src/page.css");
  const head = await l.fixes();
  await l.observe();
  await l.opens({ ...mergeable, headRefOid: head });
  await l.observe();
  assert.equal(questions(l).length, 2, JSON.stringify((await l.task()).state));
  assert.deepEqual(askedAbout(l), ["Bot 5"]);
  assert.equal(checkers(l).length, 0);
  await answers(l);
  rests(l);
  await l.observe();
  await l.observe();
  assert.equal(l.state.started.at(-1)!.requestId, l.reviewers[1].requestId);
});

test("The question about a task that started early has only its own files", async (t) => {
  const l = await earlyWorld(t, { review: [uuid(2), uuid(5)] });
  await setPlace(l.w, { chooses: "lead" });
  await l.w.limit({ type: "mac", running: "none" });
  await l.run(pair());
  const one = await l.code(1, { "one.ts": "one" });
  await l.look();
  await answers(l.w, "Bot 5");
  rests(l.w);
  await l.look();
  await one.reviews();
  await l.look();
  const two = await l.task(2);
  await two.write({ "two.ts": "two" });
  await two.ready();
  await l.look();
  await l.look();
  assert.equal(questions(l.w).length, 2);
  assert.deepEqual(
    factsOf(l.w).files.map((f) => f.path),
    ["two.ts"],
  );
});

test("“Start it anyway” during the reviews starts it once, and a later question leaves it alone", async (t) => {
  const w = await choosing(t);
  const request = await asked(w);
  await answers(w, "Bot 5", "Bot 6");
  rests(w);
  await w.observe();
  assert.equal((await reviewer(1, w, request)).status, 200);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  w.state.threads = [thread(501)];
  await ends(w, request, 1);
  await ends(w, request);
  w.end(w.agent(request.requestId));
  w.state.threads[0].resolved = true;
  pushes(w);
  w.state.files = files("src/app.ts", "src/page.css");
  w.pass(3);
  await w.observe();
  assert.deepEqual(askedAbout(w), ["Bot 6"]);
  await answers(w, "Bot 6");
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  assert.equal(checkers(w).length, 1);
});

test("“Start it anyway” after the reviews starts it once", async (t) => {
  const { w, request } = await fixed(t, ["src/app.ts"]);
  await answer(w, { answer: "merge" });
  await w.observe();
  assert.equal((await reviewer(2, w, request)).status, 200);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 2]);
  assert.deepEqual(
    stored(w).kept!.at(-1),
    request.workflow!.review![2].requestId,
  );
  assert.deepEqual((await leftOutIn(w)).toSorted(), [
    [second, "never"],
    [third, "started"],
  ]);
});

test("Once the owner started everybody that a question is about, nobody waits for its answer", async (t) => {
  const { w, request } = await fixed(t);
  assert.deepEqual(askedAbout(w), ["Bot 5", "Bot 6"]);
  assert.equal((await reviewer(1, w, request)).status, 200);
  // The answer still decides about the other one.
  assert.ok((await w.run()).choosing);
  assert.equal((await reviewer(2, w, request)).status, 200);
  assert.equal((await w.run()).choosing, undefined);
  const late = await reply(w, { reviewers: [] });
  assert.equal(late.status, 401);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
  rests(w);
  await ends(w, request, 1);
  await ends(w, request, 2);
  await w.observe();
  assert.equal((await w.run()).choosing, undefined);
  assert.equal(questions(w).length, 2);
  assert.equal(checkers(w).length, 1);
});

test("A review of the owner closes the question about the first reviewers", async (t) => {
  const w = await choosing(t);
  // Ducky looks for reviews of the owner only after Resume.
  const request = await w.launch();
  const id = request.requestId;
  w.end(w.agent(id), { status: "failed" });
  await w.observe();
  assert.equal((await w.post("workflows", { type: "resume", id })).status, 200);
  w.set(w.agent(id), { status: "running" });
  await asked(w, request);
  w.pass(1);
  const own = await byHand(w, "reviewer");
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual((await w.run()).choosing, {
    failed: "The review that you started takes the place of the reviewers.",
  });
  rests(w);
  w.end(w.agent(own.requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), []);
  assert.equal(questions(w).length, 1);
  assert.equal(checkers(w).length, 1);
});

test("A reviewer that the Chief of Staff brings back waits for its account, unlike one of the owner", async (t) => {
  const { w, request } = await fixed(t);
  await answers(w, "Bot 6");
  rests(w);
  const at = new Date().toISOString();
  const windows = [{ kind: "week" as const, used: 99 }];
  w.state.quotas.paseo = [{ provider: "codex", account: "codex", at, windows }];
  w.pass(6);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  const { state } = await w.run();
  assert.ok(state.kind === "waiting" && state.queue?.account);
  assert.equal((await reviewer(2, w, request)).status, 200);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 2]);
});

// What the results say of each reviewer that the Chief of Staff left out.
async function leftOutIn(w: World) {
  const { body } = await w.get("results?project=" + w.project.id);
  return results
    .parse(body)
    .steps.flatMap(({ botId, leftOut, startedAt }) =>
      leftOut ? [[botId, startedAt ? "started" : "never"]] : [],
    );
}

test("The final check reads who was left out, by whom and why, and asks each one once", async (t) => {
  const w = await choosing(t);
  await w.post("workflows", {
    ...{ type: "rule", sourceId: w.root, botId: third },
    rule: { lines: 500 },
  });
  const request = await opened(w);
  await w.observe();
  await w.observe();
  await answers(w, "Bot 5");
  rests(w);
  await w.observe();
  await ends(w, request);
  await w.observe();
  const { body } = await ask(w);
  assert.deepEqual(
    body.skippedReviewers.map(({ bot, by }: Record<string, string>) => [
      ...[bot, by],
    ]),
    [
      ["Bot 5", "the Chief of Staff"],
      ["Bot 6", "a rule of the project"],
    ],
  );
  assert.equal(body.skippedReviewers[0].why, because);
  const [, left] = request.workflow!.review!;
  await answer(w, { ...proof, reviewer: left.requestId });
  await w.observe();
  await w.observe();
  const { checks } = stored(w);
  const sent = checks!.at(-1)!.events.at(-1)!;
  assert.ok(sent.kind === "sent");
  w.end(w.agent(sent.requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 2, JSON.stringify((await w.run()).state));
  const { canAsk } = (await ask(w)).body;
  assert.ok(
    !canAsk.reviewers.some((r: { id: string }) => r.id === left.requestId),
  );
  const again = await ask(
    w,
    verdictOf(w, { ...proof, reviewer: left.requestId }),
  );
  assert.equal(again.status, 409);
  assert.match(again.body.error, /not in `canAsk`/);
  assert.equal(choicesOf(w).length, 1);
  // Its proof is no late review, and what a rule skipped is not counted.
  assert.deepEqual(await leftOutIn(w), [[second, "never"]]);
});
