import {
  automatic,
  git,
  noteOf,
  reasonOf,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { publishPrompt } from "../shared/publish.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import {
  type Run,
  type RunState,
  type StepId,
  type Workflow,
} from "../shared/schema/workflows.ts";
import { NotStarted } from "./orchestrators/index.ts";
import { backUp, restore } from "./storage/backups.ts";
import { decide, type Facts, type Turn } from "./workflows.ts";

const head = "a".repeat(40);
const start = Date.parse("2026-01-01T00:00:00.000Z");

const step = (n: number, more: object = {}) =>
  ({
    ...{ requestId: uuid(n), orchestrator: "paseo", projectId: uuid(8) },
    ...{ profile: "reviewer", provider: "codex", instructions: "" },
    ...{ prompt: "Go", ...more },
  }) as ApprovedLaunch;

const commenting = { comments: { account: "robot", audience: "public" } };

// A run with every step, whose review can post comments.
const aRun = (state: Partial<RunState> = {}, next: Partial<Run["next"]> = {}) =>
  ({
    ...{ id: uuid(9), projectId: uuid(8), taskId: "42", title: "Task" },
    createdAt: new Date(start).toISOString(),
    next: {
      open: { requestId: uuid(1), prompt: "Open" },
      review: [step(2, commenting)],
      fix: step(3, { profile: "findings-fixer" }),
      conflicts: undefined,
      ...next,
    },
    state: { kind: "waiting", step: "code", ...state },
  }) as Run;

const none: Turn = { kind: "none" };
const working: Turn = { kind: "working" };
const done: Turn = { kind: "done", rested: true };
const justDone: Turn = { kind: "done", rested: false };
const lost: Turn = { kind: "lost", reason: "The agent failed." };
const open: Extract<Facts["pull"], object> = {
  ...{ number: 7, url: "https://github.com/example/app/pull/7", head },
  state: "OPEN",
};
const found = {
  ...{ head, open: [5], unresolved: 1, answered: false, inText: false },
};

const reviewer = (turn: Turn, posts = true, name = "Taster") => ({
  ...{ name, posts, turn },
});

const facts = (
  { review = none, ...turns }: Partial<Record<StepId, Turn>>,
  more: Partial<Facts> = {},
): Facts => ({
  now: start,
  turns: {
    ...{ code: done, open: none, fix: none, conflicts: none },
    ...turns,
  },
  reviews: [reviewer(review)],
  reviewed: head,
  ...more,
});

// What a decision is, in one line.
const said = (run: Run, given: Facts) => {
  const next = decide(run, given).decision;
  const text =
    "reason" in next ? next.reason : "note" in next ? next.note : undefined;
  return [
    next.kind,
    "step" in next && next.step,
    "you" in next && next.you && "you",
    "fixed" in next && next.fixed && "fixed",
    "open" in next && next.open,
    text,
  ]
    .filter((v) => v !== false && v !== undefined)
    .join(" ");
};

const at = (step: StepId, you?: true) => ({ step, ...(you && { you }) });
const reviewed = { code: done, review: done };
const manual = { open: undefined };
const two = { review: [step(2, commenting), step(4, commenting)] };
const unsure: Turn = { kind: "unsure", rested: true, note: "Unknown." };
// The turns of two reviewers.
const both = (first: Turn, second: Turn, more: Partial<Facts> = {}) =>
  facts(
    {},
    {
      pull: open,
      reviews: [reviewer(first), reviewer(second, true, "Stopwatch")],
      ...more,
    },
  );

const cases: [string, Run, Facts, RegExp][] = [
  ["the code is written", aRun(), facts({ code: working }), /^waiting code$/],
  [
    "a tool does not answer",
    aRun(),
    facts({ code: { kind: "working", note: "Ducky cannot check Orca." } }),
    /^waiting code Ducky cannot check Orca/,
  ],
  [
    "the author fails",
    aRun(),
    facts({ code: lost }),
    /^stopped code The agent/,
  ],
  ["the author ends", aRun(), facts({}), /^start open$/],
  [
    "the tool cannot tell how the author ended",
    aRun(),
    facts({ code: { kind: "unsure", rested: true, note: "Unknown." } }),
    /^waiting code you Unknown/,
  ],
  [
    "the owner opens pull requests",
    aRun({}, manual),
    facts({ code: justDone }),
    /^waiting open you Choose Open PR/,
  ],
  [
    "the owner was asked, and nothing happened since",
    aRun(at("open", true), manual),
    facts({ code: justDone }),
    /^waiting open you Choose Open PR/,
  ],
  [
    "GitHub may not show the new pull request yet",
    aRun(at("open"), manual),
    facts({ code: justDone }),
    /^waiting open$/,
  ],
  ["the message works", aRun(), facts({ open: working }), /^waiting open$/],
  ["the message fails", aRun(), facts({ open: lost }), /^stopped open The/],
  [
    "the message opened nothing",
    aRun(at("open")),
    facts({ open: done }),
    /^waiting open you The agent opened no pull request/,
  ],
  [
    "GitHub does not answer",
    aRun(at("open")),
    facts({ open: done }, { pull: "unread" }),
    /^waiting open Ducky cannot check GitHub/,
  ],
  [
    "it is a draft",
    aRun(),
    facts({}, { pull: { ...open, draft: true } }),
    /^waiting open you #7 is a draft/,
  ],
  [
    "it is open but its author works",
    aRun(),
    facts({ code: working }, { pull: open }),
    /^waiting review$/,
  ],
  ["it is open", aRun(), facts({}, { pull: open }), /^start review$/],
  [
    "it is open, whatever its tool cannot tell",
    aRun(),
    facts(
      { code: { kind: "unsure", rested: true, note: "Unknown." } },
      { pull: open },
    ),
    /^start review$/,
  ],
  [
    "nobody reviews",
    aRun({}, { review: undefined, fix: undefined }),
    facts({}, { pull: open }),
    /^ready$/,
  ],
  [
    "it is closed",
    aRun(at("review")),
    facts({ review: working }, { pull: { ...open, state: "CLOSED" } }),
    /^stopped review #7 was closed/,
  ],
  [
    "it is merged",
    aRun(at("review")),
    facts({ review: working }, { pull: { ...open, state: "MERGED" } }),
    /^over review The pull request was merged/,
  ],
  [
    "the review runs",
    aRun(at("review")),
    facts({ review: working }, { pull: open }),
    /^waiting review$/,
  ],
  [
    "someone pushes during the review",
    aRun(at("review")),
    facts({ review: working }, { pull: { ...open, head: "b".repeat(40) } }),
    /^stopped review The pull request has new commits/,
  ],
  [
    "someone pushes before the fix",
    aRun(at("fix")),
    facts(reviewed, {
      ...{ pull: { ...open, head: "b".repeat(40) }, findings: found },
    }),
    /^stopped fix The pull request has new commits/,
  ],
  [
    "someone pushes while the findings are read",
    aRun(at("review")),
    facts(reviewed, {
      ...{ pull: open, findings: { ...found, head: "b".repeat(40) } },
    }),
    /^stopped review The pull request has new commits/,
  ],
  [
    "the tool of a review that waits for the owner does not answer",
    aRun(at("review", true)),
    facts(
      { review: { kind: "working", unread: true, note: "No answer." } },
      { pull: open },
    ),
    /^waiting review you No answer/,
  ],
  [
    "a review that waited for the owner works again",
    aRun(at("review", true)),
    facts({ review: working }, { pull: open }),
    /^waiting review$/,
  ],
  [
    "the reviewer fails",
    aRun(at("review")),
    facts({ review: lost }, { pull: open }),
    /^stopped review Taster: The agent failed/,
  ],
  [
    "the reviewer posts nothing on GitHub",
    aRun(at("review"), { review: [step(2)], fix: undefined }),
    facts(reviewed, { pull: open, reviews: [reviewer(done, false)] }),
    /^ready The review of Taster is in the answer/,
  ],
  [
    "one of two reviewers ended",
    aRun(at("review"), two),
    both(done, working),
    /^waiting review$/,
  ],
  [
    "one reviewer did not start yet",
    aRun(at("review"), two),
    both(working, none),
    /^start review$/,
  ],
  [
    "one reviewer did not start yet, and the pull request has conflicts",
    aRun(at("review"), {
      ...two,
      conflicts: { requestIds: [uuid(5)] } as never,
    }),
    both(done, none, { pull: { ...open, conflicts: true, base: "c" } }),
    /^start review$/,
  ],
  [
    "someone pushes before the second review starts",
    aRun(at("review"), two),
    both(done, none, { pull: { ...open, head: "b".repeat(40) } }),
    /^stopped review The pull request has new commits/,
  ],
  [
    "one reviewer fails before the other one starts",
    aRun(at("review"), two),
    both(lost, none),
    /^stopped review Taster: The agent failed/,
  ],
  [
    "one reviewer has a question while the other one works",
    aRun(at("review"), two),
    both(working, { kind: "working", note: "The agent has a question." }),
    /^waiting review Stopwatch: The agent has a question/,
  ],
  [
    "the tool cannot tell how one reviewer ended while the other one works",
    aRun(at("review"), two),
    both(unsure, working),
    /^waiting review$/,
  ],
  [
    "only the reviewer whose end is not known is left",
    aRun(at("review"), two),
    both(unsure, done),
    /^waiting review you Taster: Unknown/,
  ],
  [
    "the last of two reviewers just ended, and the first one has findings",
    aRun(at("review"), two),
    both(done, justDone, { findings: found }),
    /^waiting review$/,
  ],
  [
    "both reviewers ended",
    aRun(at("review"), two),
    both(done, done, { findings: { ...found, open: [5, 6] } }),
    /^start fix$/,
  ],
  [
    "both reviewers ended without a finding",
    aRun(at("review"), two),
    both(done, done, { findings: { ...found, open: [], unresolved: 0 } }),
    /^ready 0$/,
  ],
  [
    "only one of two reviewers posts",
    aRun(at("review"), two),
    facts(
      {},
      {
        ...{ pull: open, findings: { ...found, open: [], unresolved: 0 } },
        reviews: [reviewer(done), reviewer(done, false, "Stopwatch")],
      },
    ),
    /^ready 0 The review of Stopwatch is in the answer/,
  ],
  [
    "the comments cannot be read",
    aRun(at("review")),
    facts(reviewed, { pull: open, findings: "unread" }),
    /^waiting review Ducky cannot check GitHub/,
  ],
  [
    "nothing was found",
    aRun(at("review")),
    facts(reviewed, {
      ...{ pull: open, findings: { ...found, open: [], unresolved: 0 } },
    }),
    /^ready 0$/,
  ],
  [
    "GitHub may not show the comments yet",
    aRun(at("review")),
    facts(
      { review: justDone },
      { pull: open, findings: { ...found, open: [], unresolved: 0 } },
    ),
    /^waiting review$/,
  ],
  [
    "the findings are only in the text",
    aRun(at("review")),
    facts(reviewed, {
      pull: open,
      findings: { ...found, open: [], unresolved: 0, inText: true },
    }),
    /^ready A review has findings in its text/,
  ],
  [
    "there are findings",
    aRun(at("review")),
    facts(reviewed, { pull: open, findings: found }),
    /^start fix$/,
  ],
  [
    "nobody fixes the findings",
    aRun(at("review"), { fix: undefined }),
    facts(reviewed, { pull: open, findings: found }),
    /^ready 1$/,
  ],
  [
    "the author works on something else",
    aRun(at("review")),
    facts({ code: working, review: done }, { pull: open, findings: found }),
    /^waiting fix The agent that wrote the code is working/,
  ],
  [
    "a forgotten fix answered the findings",
    aRun(at("review")),
    facts(reviewed, { pull: open, findings: { ...found, answered: true } }),
    /^stopped fix An agent already answered/,
  ],
  [
    "the fix runs, whoever pushes",
    aRun(at("fix")),
    facts(
      { ...reviewed, fix: working },
      { pull: { ...open, head: "b".repeat(40) } },
    ),
    /^waiting fix$/,
  ],
  [
    "the fix fails",
    aRun(at("fix")),
    facts({ ...reviewed, fix: lost }, { pull: open }),
    /^stopped fix The agent failed/,
  ],
  [
    "GitHub may not show the fix yet",
    aRun(at("fix")),
    facts({ ...reviewed, fix: justDone }, { pull: open, findings: found }),
    /^waiting fix$/,
  ],
  [
    "the fix ends",
    aRun(at("fix")),
    facts(
      { ...reviewed, fix: done },
      { pull: open, findings: { ...found, answered: true, unresolved: 2 } },
    ),
    /^ready fixed 2$/,
  ],
  [
    "14 days pass",
    aRun(at("fix")),
    facts({ fix: working }, { now: start + 14 * 86_400_000 + 1 }),
    /^stopped fix 14 days have passed/,
  ],
  [
    "the project is gone",
    aRun(),
    facts({}, { project: { kind: "gone", reason: "Hidden." } }),
    /^stopped code Hidden/,
  ],
  [
    "the project cannot be checked",
    aRun(),
    facts({}, { project: { kind: "missing", reason: "Git." } }),
    /^waiting code Git\. Then the workflow continues by itself/,
  ],
];

const base = "c".repeat(40);
const newBase = "d".repeat(40);
const pushed = "b".repeat(40);
const stuck = { ...open, conflicts: true, base, intoDefault: true };
const clean = { ...stuck, conflicts: false };
const { requestId: _, ...solver } = step(4, { profile: "conflict-fixer" });
const solvers = {
  conflicts: { ...solver, requestIds: [uuid(4), uuid(5), uuid(6)] },
};
const readyState = { kind: "ready", at: "", open: 1 } as Partial<RunState>;
// Whose steps ended, with one finding left.
const ended = (
  state: Partial<RunState> = readyState,
  more: Partial<Run> = {},
): Run => ({
  ...aRun({}, solvers),
  ...{ result: { open: 1 }, state: state as RunState, ...more },
});
const solving = { kind: "waiting", step: "conflicts" } as const;
const tried = { fixes: [{ head, base }] };

cases.push(
  [
    "a pull request opens with conflicts",
    aRun({}, solvers),
    facts({}, { pull: stuck }),
    /^start conflicts$/,
  ],
  [
    "a pull request opens without conflicts",
    aRun({}, solvers),
    facts({}, { pull: clean }),
    /^start review$/,
  ],
  [
    "nobody solves conflicts",
    aRun(),
    facts({}, { pull: stuck }),
    /^start review$/,
  ],
  [
    "GitHub has not decided before the review",
    aRun({}, solvers),
    facts({}, { pull: { ...stuck, conflicts: undefined } }),
    /^waiting code GitHub has not decided/,
  ],
  [
    "a draft has conflicts",
    aRun({}, solvers),
    facts({}, { pull: { ...stuck, draft: true } }),
    /^waiting open you #7 is a draft/,
  ],
  [
    "conflicts come during the review",
    aRun(at("review"), solvers),
    facts({ review: working }, { pull: stuck }),
    /^waiting review$/,
  ],
  [
    "a review with conflicts has findings",
    aRun(at("review"), solvers),
    facts(reviewed, { pull: stuck, findings: found }),
    /^start fix$/,
  ],
  [
    "conflicts come during the fix",
    aRun(at("fix"), solvers),
    facts({ ...reviewed, fix: working }, { pull: stuck }),
    /^waiting fix$/,
  ],
  [
    "the steps end with conflicts",
    aRun(at("fix"), solvers),
    facts(
      { ...reviewed, fix: done },
      { pull: stuck, findings: { ...found, open: [] } },
    ),
    /^start conflicts$/,
  ],
  [
    "a ready task gets conflicts",
    ended(),
    facts({}, { pull: stuck }),
    /^start conflicts$/,
  ],
  [
    "a ready task gets conflicts after a month",
    ended(),
    facts({}, { pull: stuck, now: start + 30 * 86_400_000 }),
    /^start conflicts$/,
  ],
  ["a ready task has none", ended(), facts({}, { pull: clean }), /^same$/],
  [
    "GitHub has not decided about a ready task",
    ended(),
    facts({}, { pull: { ...stuck, conflicts: undefined } }),
    /^same$/,
  ],
  [
    "a ready task becomes a draft",
    ended(),
    facts({}, { pull: { ...stuck, draft: true } }),
    /^same$/,
  ],
  [
    "the pull request of a ready task builds on another one",
    ended(),
    facts({}, { pull: { ...stuck, intoDefault: false } }),
    /^same$/,
  ],
  [
    "the project of a ready task with conflicts cannot be checked",
    ended(),
    facts({}, { project: { kind: "silent", reason: "Git." } }),
    /^waiting conflicts Git/,
  ],
  [
    "the project of a ready task is not found",
    ended(),
    facts({}, { project: { kind: "missing", reason: "Git." } }),
    /^same$/,
  ],
  [
    "GitHub does not answer about a ready task with conflicts",
    ended(),
    facts({}, { pull: "unread" }),
    /^waiting conflicts Ducky cannot check GitHub/,
  ],
  [
    "the commit of the base branch is not known",
    ended(),
    facts({}, { pull: { ...stuck, base: undefined } }),
    /^waiting conflicts Ducky cannot check GitHub/,
  ],
  [
    "a ready task is closed",
    ended(),
    facts({}, { pull: { ...stuck, state: "CLOSED" } }),
    /^over conflicts #7 was closed/,
  ],
  [
    "the author is busy when conflicts come",
    ended(),
    facts({ code: working }, { pull: stuck }),
    /^waiting conflicts The agent that wrote the code is working/,
  ],
  [
    "the owner chose Fix conflicts",
    ended(),
    facts({}, { pull: stuck, byHand: "working" }),
    /^same$/,
  ],
  [
    "the fix of the owner solved nothing",
    ended(),
    facts({}, { pull: stuck, byHand: "ended" }),
    /^stopped conflicts .*fix that you started/,
  ],
  [
    "the fix of conflicts runs",
    ended(solving),
    facts({ conflicts: working }, { pull: stuck, ...tried }),
    /^waiting conflicts$/,
  ],
  [
    "the state was lost while a fix of conflicts runs",
    ended(),
    facts({ conflicts: working }, { pull: stuck, ...tried }),
    /^waiting conflicts$/,
  ],
  [
    "the fix of conflicts fails",
    ended(solving),
    facts({ conflicts: lost }, { pull: stuck, ...tried }),
    /^stopped conflicts The agent failed/,
  ],
  [
    "GitHub may not show the merge yet",
    ended(solving),
    facts({ conflicts: justDone }, { pull: stuck, ...tried }),
    /^waiting conflicts$/,
  ],
  [
    "the conflicts of a ready task are solved",
    ended(solving),
    facts(
      { conflicts: justDone },
      { pull: { ...clean, head: pushed }, ...tried },
    ),
    /^ready 1$/,
  ],
  [
    "the conflicts are solved before the review",
    aRun(at("conflicts"), solvers),
    facts(
      { conflicts: justDone },
      { pull: { ...clean, head: pushed }, ...tried },
    ),
    /^start review$/,
  ],
  [
    "GitHub has not decided about the merge",
    ended(solving),
    facts(
      { conflicts: done },
      { pull: { ...stuck, head: pushed, conflicts: undefined }, ...tried },
    ),
    /^waiting conflicts GitHub has not decided/,
  ],
  [
    "the agent pushes nothing",
    ended(solving),
    facts({ conflicts: done }, { pull: stuck, ...tried }),
    /^stopped conflicts .*pushed nothing/,
  ],
  [
    "the same conflicts stay after the push",
    ended(solving),
    facts({ conflicts: done }, { pull: { ...stuck, head: pushed }, ...tried }),
    /^stopped conflicts The conflicts are still there after the fix/,
  ],
  [
    "a new base branch gives conflicts after the push",
    ended(solving),
    facts(
      { conflicts: done },
      { pull: { ...stuck, head: pushed, base: newBase }, ...tried },
    ),
    /^start conflicts$/,
  ],
  [
    "conflicts come back later",
    ended(readyState, { settled: 1 }),
    facts({}, { pull: { ...stuck, head: pushed }, ...tried }),
    /^start conflicts$/,
  ],
  [
    "only the base branch moved since a fix",
    ended(readyState, { settled: 1 }),
    facts({}, { pull: { ...stuck, base: newBase }, ...tried }),
    /^start conflicts$/,
  ],
  [
    "the same two commits conflict again",
    ended(readyState, { settled: 1 }),
    facts({}, { pull: stuck, ...tried }),
    /^stopped conflicts Ducky already tried/,
  ],
  [
    "conflicts come a fourth time",
    ended(readyState, { settled: 3 }),
    facts(
      {},
      { pull: stuck, fixes: [1, 2, 3].map((n) => ({ head: String(n), base })) },
    ),
    /^stopped conflicts Ducky already started 3 fixes/,
  ],
);

for (const [name, run, given, expected] of cases)
  test("Decides when " + name, () => assert.match(said(run, given), expected));

for (const tool of ["paseo", "orca"] as const)
  test(`A task goes from its code to a fixed pull request in ${tool}, with one notification`, async (t) => {
    const w = await world(t, automatic, tool);
    const request = await w.launch();
    const { open, review, fix } = request.workflow!;
    const author = w.agent(request.requestId);
    await w.observe();
    assert.equal(await w.at(), "waiting code");
    w.write(request);
    await w.observe();
    await w.observe();
    assert.deepEqual(w.state.sent, [{ id: author, prompt: open!.prompt }]);
    assert.equal(await w.at(), "waiting open");

    w.end(author);
    w.openPull(request);
    w.state.threads = [thread(502), thread(501)];
    await w.observe();
    await w.observe();
    assert.equal(w.state.started.length, 2);
    const reviewer = w.state.started[1];
    assert.equal(reviewer.requestId, review![0].requestId);
    assert.match(reviewer.prompt, /pull\/7 at [a-f0-9]{40}/);
    assert.match(reviewer.prompt, new RegExp(w.state.pull!.headRefOid!));
    assert.doesNotMatch(reviewer.prompt, /<number|<commit/);
    const run = await w.run();
    assert.deepEqual(run.pull, { number: 7, url: w.state.pull!.url });
    assert.equal("next" in run, false);
    const waits = (await w.read()).agents.find((a) => a.id === author)!;
    assert.equal(waits.progress!.kind, "followed");

    w.end(w.agent(review![0].requestId));
    w.pass(3);
    await w.observe();
    await w.observe();
    assert.equal(w.state.sent.length, 2);
    assert.equal(w.state.sent[1].id, author);
    assert.match(w.state.sent[1].prompt, /these IDs: 501, 502\./);
    assert.equal(await w.at(), "waiting fix");
    // The fixer pushes, and refuses one of them.
    w.state.pull!.headRefOid = "b".repeat(40);
    w.state.threads = [thread(501, { resolved: true }), thread(502)];
    w.end(author);
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
    w.pass(3);
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "ready");
    assert.deepEqual([state.open, state.fixed], [1, true]);
    await w.observe();
    assert.deepEqual(await w.news(), ["workflow-ready"]);
    // Nothing starts a second round.
    assert.equal(w.state.started.length + w.state.sent.length, 4);
    const { assignments } = await w.read();
    const of = (id: string) => assignments!.find((a) => a.requestId === id)!;
    assert.equal(of(fix!.requestId).workflow, request.requestId);
    assert.equal(of(review![0].requestId).workflow, request.requestId);
    assert.equal(of(review![0].requestId).planned, undefined);
    assert.equal(of(request.requestId).workflow, undefined);
  });

test("Without the option, the owner opens the pull request and the review starts", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "waiting" && state.you);
  assert.equal(state.note, "Choose Open PR.");
  // Like any agent that finished.
  assert.deepEqual(await w.news(), ["agent-finished"]);
  assert.equal(w.state.sent.length, 0);

  const agent = (await w.read()).agents[0];
  const sent = await w.post("publish", {
    ...{ requestId: crypto.randomUUID(), agentId: agent.id, draft: true },
    updatedAt: agent.updatedAt,
    prompt: publishPrompt(agent.unsent!, true),
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await w.observe();
  assert.equal((await w.run()).state.kind, "waiting");
  w.end(agent.id);
  w.openPull(request, { draft: true });
  await w.observe();
  assert.match(await noteOf(w), /draft/);
  assert.equal(w.state.started.length, 1);
  w.state.pull!.draft = false;
  await w.observe();
  assert.equal(w.state.started.length, 2);
});

test("A review without findings makes the task ready", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.end(review(request));
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.deepEqual([state.open, state.note], [0, undefined]);
});

test("Findings in the text of the review are never called none", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.state.inText = [w.state.pull!.headRefOid!];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready" && state.open === undefined);
  assert.match(state.note!, /findings in its text/);
});

test("A bot that fixes reviews gets the findings in a new worktree, once", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(review(request));
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 3);
  assert.equal(w.state.started[2].requestId, request.workflow!.fix!.requestId);
  assert.equal(w.state.sent.length, 1);
  w.end(w.agent(request.workflow!.fix!.requestId));
  w.state.threads = [thread(501, { resolved: true })];
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.deepEqual([state.open, state.fixed], [0, true]);
});

test("An empty trigger starts nothing", async (t) => {
  const w = await world(t, { ...automatic, review: undefined });
  const request = await w.launch();
  assert.deepEqual(Object.keys(request.workflow!).length, 4);
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal(w.state.started.length, 1);
});

test("A reviewer without comments leaves its answer to the owner", async (t) => {
  const w = await world(t, automatic);
  w.bots[1].comments = false;
  await w.post("bots", { type: "save", bots: [w.bots[1]] });
  const request = await w.reviewing();
  assert.equal(request.workflow!.fix, undefined);
  w.end(review(request));
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready" && state.open === undefined);
  assert.match(state.note!, /answer of its agent/);
});

const stops: [string, RegExp, (w: World, r: ApprovedLaunch) => unknown][] = [
  [
    "someone else pushes",
    /new commits/,
    (w) => (w.state.pull!.headRefOid = "b".repeat(40)),
  ],
  [
    "the pull request is closed",
    /#7 was closed/,
    (w) => (w.state.pullState = "CLOSED"),
  ],
  [
    "the reviewer fails",
    /agent failed/,
    (w, r) => w.end(review(r), { status: "failed" }),
  ],
  [
    "the reviewer is stopped",
    /was stopped/,
    (w, r) => {
      w.end(review(r), { status: "idle" });
      w.state.completed = false;
      w.pass(2);
    },
  ],
  [
    "the reviewer is gone",
    /no longer in Paseo/,
    (w, r) => {
      w.state.agents = w.state.agents.filter((a) => a.id !== review(r));
      w.pass(6);
    },
  ],
  ["14 days pass", /14 days/, (w) => w.pass(15 * 24 * 60)],
  [
    "the project is removed",
    /unavailable/,
    (w) => w.post("projects/remove", { sourceId: w.root }),
  ],
  [
    "the account of the next step is gone",
    /account/,
    (w, r) => {
      w.sql(
        "UPDATE workflowRuns SET record=json_set(record,'$.next.fix.account','gone')",
      );
      w.state.threads = [thread(501)];
      w.end(review(r));
    },
  ],
];

for (const [name, reason, change] of stops)
  test(`The workflow stops and says why when ${name}`, async (t) => {
    const w = await world(t, { ...automatic, fix: uuid(3) });
    const request = await w.reviewing();
    await change(w, request);
    await w.observe();
    if (name.includes("removed"))
      await w.post("projects", { sourceId: w.root });
    assert.match(await reasonOf(w), reason);
    // It does not go on later either.
    w.state.completed = true;
    w.state.pullState = "OPEN";
    await w.observe();
    assert.match(await reasonOf(w), reason);
    assert.equal(w.state.started.length, 2);
    assert.deepEqual(
      (await w.news()).filter((kind) => kind !== "agent-finished"),
      ["workflow-stopped"],
    );
  });

test("A merge by the owner ends the workflow without a notification", async (t) => {
  const w = await world(t, automatic);
  await w.reviewing();
  w.state.pullState = "MERGED";
  await w.observe();
  assert.equal((await w.run()).dismissed, true);
  assert.deepEqual(await w.news(), []);
});

test("A task that was ready needs nobody after its merge", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal((await w.run()).dismissed, undefined);
  w.state.pullState = "MERGED";
  await w.observe();
  const { dismissed, state } = await w.run();
  assert.deepEqual([dismissed, state.kind], [true, "ready"]);
});

test("What does not answer makes the workflow wait and say so", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  // The message needs every tool.
  w.state.down = ["orca"];
  await w.observe();
  assert.match(await noteOf(w), /Orca/);
  w.state.down = ["paseo"];
  await w.observe();
  assert.match(await noteOf(w), /Paseo/);
  w.state.down = [];
  w.state.githubDown = true;
  await w.observe();
  assert.match(await noteOf(w), /GitHub/);
  assert.equal(w.state.sent.length, 0);
  w.state.githubDown = false;
  await w.observe();
  assert.equal(w.state.sent.length, 1);

  w.end(w.agent(request.requestId));
  w.openPull(request);
  w.state.queue = () =>
    Promise.reject(new NotStarted("Orca is busy. Try again.", true));
  await w.observe();
  assert.match(await noteOf(w), /Orca is busy/);
  w.state.queue = undefined;
  await w.observe();
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.state.down = ["orca"];
  await w.observe();
  assert.match(await noteOf(w), /Orca/);
  assert.equal(w.state.sent.length, 1);
  w.state.down = [];
  await w.observe();
  assert.equal(w.state.sent.length, 2);
});

test("GitHub that fails during a check never stops the workflow", async (t) => {
  for (const at of ["open", "fix"] as const) {
    const w = await world(t, automatic, "orca");
    const request = at === "fix" ? await w.reviewing() : await w.launch();
    if (at === "open") w.write(request);
    else {
      w.state.threads = [thread(501)];
      w.end(review(request));
    }
    const before = w.state.sent.length;
    // The message waits for its turn, and everything is checked again.
    w.state.queue = async () => {
      w.state.githubDown = true;
    };
    await w.observe();
    assert.equal(w.state.sent.length, before, at);
    assert.equal(await w.at(), "waiting " + at);
    assert.ok(await noteOf(w));
    w.state.queue = undefined;
    w.state.githubDown = false;
    await w.observe();
    assert.equal(w.state.sent.length, before + 1, at);
    t.mock.timers.reset();
  }
});

test("A message that opened nothing asks the owner, and goes on after an answer", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  const author = w.agent(request.requestId);
  w.write(request);
  await w.observe();
  w.end(author);
  await w.observe();
  assert.deepEqual(await w.news(), []);
  w.pass(3);
  await w.observe();
  assert.match(await noteOf(w), /opened no pull request/);
  assert.deepEqual(await w.news(), ["agent-finished"]);
  // The owner answers in the tool.
  w.set(author, { status: "running" });
  await w.observe();
  assert.equal(await noteOf(w), "");
  w.end(author);
  w.openPull(request);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  assert.equal(w.state.sent.length, 1);
});

test("The pause of planned starts holds every step", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  await w.post("plans", { type: "pause", paused: true });
  await w.observe();
  assert.match(await noteOf(w), /paused on the Agents page/);
  assert.equal(w.state.sent.length, 0);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

test("A pause or a stop while a step waits for its turn prevents it", async (t) => {
  for (const act of ["pause", "stop"] as const) {
    const w = await world(t, automatic, "orca");
    const request = await w.launch();
    w.write(request);
    w.state.queue = async () => {
      const answer = await (act === "pause"
        ? w.post("plans", { type: "pause", paused: true })
        : w.post("workflows", { type: "stop", id: request.requestId }));
      assert.equal(answer.status, 200);
    };
    await w.observe();
    assert.equal(w.state.sent.length, 0);
    assert.equal(
      await w.at(),
      act === "pause" ? "waiting open" : "stopped code",
    );
    t.mock.timers.reset();
  }
});

test("Three agents run without a click, planned ones and messages included", async (t) => {
  const w = await world(t, automatic);
  // One message and one review of two tasks.
  await w.reviewing();
  const second = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(second);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  // Two planned agents want the last place.
  w.state.agents.push({
    ...w.state.agents[0],
    ...{ id: "before", launchId: undefined, path: w.root, cwd: w.root },
    status: "running",
  });
  for (const taskId of ["example/app#3", "example/app#4"]) {
    const { workflow: _, ...request } = w.approved({ taskId });
    const planned = await w.post("plans", {
      ...{ type: "create", request },
      condition: { type: "agent", id: "before" },
    });
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
  }
  w.end("before");
  await w.observe();
  assert.equal(w.state.started.length, 4);
  // The next step of the second task waits for a place too.
  w.end(w.agent(second.requestId));
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 5);
  const { plans } = await w.read();
  assert.deepEqual(plans!.list, []);
  const third = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(third);
  await w.observe();
  const { state } = await w.run(third.requestId);
  assert.ok(state.kind === "waiting");
  assert.match(state.note!, /3 agents that Ducky started/);
});

test("A crash between a step and its answer never starts it again", async (t) => {
  for (const at of ["open", "review", "fix"] as const) {
    const w = await world(t, automatic);
    let request: ApprovedLaunch;
    if (at === "fix") {
      request = await w.reviewing();
      w.state.threads = [thread(501)];
      w.end(review(request));
    } else {
      request = await w.launch();
      w.write(request);
      if (at === "review") w.openPull(request);
    }
    const count = () => w.state.started.length + w.state.sent.length;
    const before = count();
    w.state.answer = () => Promise.reject(Error("private"));
    await w.observe();
    assert.equal(count(), before + 1, at);
    // What a process that is killed then leaves behind: the state from before.
    w.sql(
      "UPDATE workflowRuns SET record=json_set(record,'$.state',json(?))",
      JSON.stringify({ kind: "waiting", step: "code" }),
    );
    w.state.answer = undefined;
    await w.restart();
    await w.observe();
    await w.observe();
    assert.equal(count(), before + 1, at);
    assert.equal(await w.at(), "waiting " + at);
    w.pass(6);
    await w.observe();
    await w.observe();
    assert.match(await reasonOf(w), /not confirmed/);
    assert.equal(count(), before + 1, at);
    t.mock.timers.reset();
  }
});

test("An implementer whose start is never confirmed stops its workflow", async (t) => {
  const w = await world(t, automatic);
  w.state.answer = () => Promise.reject(Error("private"));
  await w.launch();
  await w.observe();
  assert.equal(await w.at(), "waiting code");
  w.pass(6);
  await w.observe();
  assert.match(await reasonOf(w), /not confirmed/);
});

test("A start that reached no agent leaves no workflow, and the earlier one goes on", async (t) => {
  const w = await world(t, automatic);
  const first = await w.launch();
  w.state.queue = () => Promise.reject(new NotStarted("Nothing was started."));
  const second = w.approved();
  assert.equal((await w.post("launch", second)).status, 409);
  assert.equal(await w.run(second.requestId), undefined);
  assert.equal((await w.run(first.requestId)).state.kind, "waiting");
  // The same request can work later, and takes the place of the earlier one.
  w.state.queue = undefined;
  await w.launch(second);
  assert.equal(await w.run(first.requestId), undefined);
  assert.equal((await w.run()).id, second.requestId);
  await w.observe();
  assert.deepEqual(await w.news(), []);
});

test("A restored database pauses the workflows and repeats no step", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  backUp(w.dbPath, "before.sqlite");
  await w.observe();
  assert.equal(w.state.started.length, 2);
  await w.restart(() => restore(w.dbPath, "before.sqlite"));
  await w.observe();
  assert.match(await noteOf(w), /paused on the Agents page/);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.match(await reasonOf(w), /already started/);
  assert.equal(w.state.started.length, 2);
});

test("After a restore, the owner asks for a pull request that Ducky may have asked for", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  backUp(w.dbPath, "before.sqlite");
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  // The agent opened nothing, so only the lost record could tell.
  w.end(w.agent(request.requestId));
  await w.restart(() => restore(w.dbPath, "before.sqlite"));
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.match(await noteOf(w), /Choose Open PR/);
  // The rest of the workflow goes on.
  w.openPull(request);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});

test("After a restore, the author never gets the findings twice", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  backUp(w.dbPath, "before.sqlite");
  w.state.threads = [thread(501)];
  w.end(review(request));
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  // A check failed, so nothing on GitHub shows that it had them.
  w.end(w.agent(request.requestId));
  await w.restart(() => restore(w.dbPath, "before.sqlite"));
  await w.post("plans", { type: "pause", paused: false });
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.deepEqual([state.open, state.fixed], [1, undefined]);
});

test("Nothing is sent while another agent fixes the pull request", async (t) => {
  for (const fix of ["author", uuid(3)] as const) {
    const w = await world(t, { ...automatic, fix });
    const request = await w.reviewing();
    // As after a click on Address feedback.
    const requestId = crypto.randomUUID();
    const agentId = w.agent(requestId);
    const author = w.state.agents[0];
    w.state.agents.push({
      ...{ ...author, id: agentId, launchId: requestId, status: "running" },
      ...{ cwd: w.root, path: w.root },
    });
    const { assignments } = await w.read();
    const record = {
      ...assignments!.find((a) => a.prNumber),
      ...{ requestId, agentId, profile: "review-fixer", workflow: undefined },
      workspaceId: w.root,
    };
    w.sql(
      "INSERT INTO assignments VALUES (?,?,?,?)",
      ...[requestId, w.project.id, "x", JSON.stringify(record)],
    );
    w.state.threads = [thread(501)];
    w.end(review(request));
    await w.observe();
    await w.observe();
    assert.match(await noteOf(w), /already fixing this pull request/);
    assert.equal(w.state.started.length + w.state.sent.length, 3);
    w.end(agentId);
    await w.observe();
    assert.equal(w.state.started.length + w.state.sent.length, 4);
    t.mock.timers.reset();
  }
});

test("Messages that go out together, or whose workflow stopped, keep their place", async (t) => {
  const w = await world(t, automatic);
  const requests = [];
  for (const n of [1, 2, 3, 4]) {
    const request = await w.launch(w.approved({ taskId: "example/app#" + n }));
    w.write(request);
    requests.push(request);
  }
  // Every tool takes some time to answer.
  w.state.answer = () => new Promise((done) => setTimeout(done, 300));
  await w.observe();
  assert.equal(w.state.sent.length, 3);
  const asked = w.state.sent[0].id;
  const first = requests.find((r) => w.agent(r.requestId) === asked)!;
  await w.post("workflows", { type: "stop", id: first.requestId });
  await w.observe();
  assert.equal(w.state.sent.length, 3);
  w.end(asked);
  await w.observe();
  assert.equal(w.state.sent.length, 4);
});

test("A push by hand before the pull request does not stop the workflow", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  const { pull } = w.state;
  w.state.pull = undefined;
  await w.observe();
  assert.match(await noteOf(w), /no work to send/);
  assert.equal(w.state.sent.length, 0);
  // The agent may have done nothing, so the owner knows.
  assert.deepEqual(await w.news(), ["agent-finished"]);
  w.state.pull = pull;
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});

test("Another agent in the worktree of the author holds the message", async (t) => {
  const w = await world(t, automatic, "orca");
  const request = await w.launch();
  w.write(request);
  const guest = { ...w.state.agents[0], id: "guest", launchId: undefined };
  w.state.agents.push({ ...guest, status: "running" });
  await w.observe();
  assert.match(await noteOf(w), /Another agent is working in this worktree/);
  w.state.agents.pop();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

for (const [name, stop, back] of [
  [
    "GitHub",
    (w) => (w.state.githubDown = true),
    (w) => (w.state.githubDown = false),
  ],
  ["Paseo", (w) => w.state.down.push("paseo"), (w) => w.state.down.pop()],
  [
    "the tool's record",
    (w) => (w.state.completed = Error("private")),
    (w) => (w.state.completed = true),
  ],
] as [string, (w: World) => unknown, (w: World) => unknown][])
  test(`A workflow that waits for the owner still does while ${name} cannot be read`, async (t) => {
    const w = await world(t);
    const request = await w.launch();
    w.write(request);
    const you = async () => {
      const { state } = await w.run();
      return state.kind === "waiting" && state.you;
    };
    await w.observe();
    assert.match(await noteOf(w), /Choose Open PR/);
    for (const draft of [false, true]) {
      if (draft) w.openPull(request, { draft });
      await w.observe();
      assert.equal(await you(), true);
      stop(w);
      await w.observe();
      assert.equal(await you(), true);
      if (!draft) assert.match(await noteOf(w), /cannot/);
      back(w);
      await w.observe();
      assert.equal(await you(), true);
    }
    assert.match(await noteOf(w), /draft/);
    assert.deepEqual(await w.news(), ["agent-finished"]);
  });

test("A pause after no work to send still leaves the workflow to the owner", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  w.state.pull = undefined;
  await w.observe();
  for (const paused of [true, false]) {
    await w.post("plans", { type: "pause", paused });
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "waiting");
    assert.match(state.note!, paused ? /paused/ : /no work to send/);
    assert.equal(state.you, true);
  }
  assert.deepEqual(await w.news(), ["agent-finished"]);
});

test("An author archived before the message for the pull request stops the workflow", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  await w.post("plans", { type: "pause", paused: true });
  w.write(request);
  await w.observe();
  assert.match(await noteOf(w), /paused/);
  w.pass(6);
  w.state.agents = [];
  await w.observe();
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(await reasonOf(w), "Its agent is no longer in Paseo.");
  assert.equal(w.state.sent.length, 0);
});

test("An agent that ended can be archived", async (t) => {
  const w = await world(t, { fix: uuid(3) });
  const archive = (id: string) =>
    w.state.agents.splice(
      w.state.agents.findIndex((a) => a.id === id),
      1,
    );
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  w.pass(6);
  // Ducky never saw it at rest.
  archive(w.agent(request.requestId));
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  const reviewer = review(request);
  w.state.threads = [thread(501)];
  w.end(reviewer);
  await w.post("plans", { type: "pause", paused: true });
  await w.observe();
  w.pass(6);
  archive(reviewer);
  await w.observe();
  assert.match(await noteOf(w), /paused/);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(w.state.started.length, 3);
});

test("An update of Ducky that words a prompt in another way keeps the approved steps", async (t) => {
  const w = await world(t, { ...automatic, fix: "author" });
  const request = await w.launch();
  w.sql(
    "UPDATE workflowRuns SET record = replace(replace(record, 'Run the checks', 'Do the checks'), 'Review the diff', 'Check the diff')",
  );
  w.write(request);
  await w.observe();
  assert.match(w.state.sent[0].prompt, /Do the checks/);
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.match(w.state.started[1].prompt, /^Check the diff/);
  w.state.threads = [thread(501)];
  w.end(review(request));
  await w.observe();
  assert.match(w.state.sent[1].prompt, /Do the checks/);
  assert.equal(await w.at(), "waiting fix");
});

test("The owner stops a workflow, and its agent goes on", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  const id = request.requestId;
  const act = async (type: string) =>
    (await w.post("workflows", { type, id })).status;
  assert.equal(await act("dismiss"), 409);
  assert.equal(await act("stop"), 200);
  assert.equal(await act("stop"), 200);
  assert.equal(await reasonOf(w), "You stopped it.");
  const agents = w.state.agents.map((a) => a.status);
  assert.deepEqual(agents, ["done", "running"]);
  w.state.threads = [thread(501)];
  await w.observe();
  assert.deepEqual(await w.news(), []);
  w.end(review(request));
  await w.observe();
  assert.equal(await w.at(), "stopped review");
  assert.equal(w.state.sent.length, 1);
  // Its result is for the owner now.
  assert.deepEqual(await w.news(), ["agent-finished"]);
  assert.equal(
    (await w.post("workflows", { type: "stop", id: uuid(99) })).status,
    404,
  );
});

test("The owner dismisses a workflow that stopped, and later work still shows", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  const id = request.requestId;
  w.end(w.agent(id), { status: "failed" });
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  assert.equal((await w.post("workflows", { type: "stop", id })).status, 409);
  assert.equal(
    (await w.post("workflows", { type: "dismiss", id })).status,
    200,
  );
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  w.end(w.agent(id));
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped", "agent-finished"]);
  const { agents } = await w.read();
  assert.equal(agents[0].progress!.kind, "unread");
});

test("A change of the workflow or of its bots applies to the next tasks only", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  const late = w.approved({ taskId: "example/app#2" });
  await w.post("bots", { type: "delete", id: uuid(2) });
  const { workflows } = await w.read();
  // The trigger of the deleted bot is empty.
  assert.equal(workflows!.saved[0].review, undefined);
  assert.equal(workflows!.saved[0].fix, "author");
  const refused = await w.post("launch", late);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /workflow changed/);
  await w.post("workflows", {
    type: "save",
    workflow: { ...workflows!.saved[0], on: false },
  });
  w.write(request);
  w.openPull(request);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  assert.equal(w.state.started[1].prompt.includes("Be brief."), true);
});

test("A launch with steps that the owner did not see is refused", async (t) => {
  const w = await world(t, automatic);
  const good = w.approved();
  const { review, open } = good.workflow!;
  const forged: [object, number][] = [
    [
      {
        workflow: {
          ...good.workflow,
          review: [{ ...review![0], prompt: "Go." }],
        },
      },
      409,
    ],
    [{ workflow: {} }, 409],
    [
      {
        workflow: {
          ...good.workflow,
          open: { ...open, requestId: good.requestId },
        },
      },
      409,
    ],
    [{ profile: "investigator", bot: undefined }, 400],
  ];
  for (const [change, status] of forged)
    assert.equal(
      (await w.post("launch", { ...good, ...change })).status,
      status,
    );
  await w.post("workflows", {
    ...{ type: "save", workflow: { ...w.workflow, on: false } },
  });
  assert.equal((await w.post("launch", good)).status, 409);
  assert.equal(w.state.started.length, 0);
  assert.deepEqual((await w.read()).workflows!.runs, []);
});

test("The form gets the default branch, with its latest commit if GitHub answers", async (t) => {
  const w = await world(t);
  const read = () => w.get(`projects/${w.project.id}/start`);
  const found = { status: 200, body: { base: "main" } };
  git(w.github, "commit", "-q", "--allow-empty", "-m", "Newer");
  assert.deepEqual(await read(), found);
  const latest = git(w.github, "rev-parse", "main");
  assert.equal(git(w.root, "rev-parse", "origin/main"), latest);
  git(w.root, "config", "core.sshCommand", "false");
  assert.deepEqual(await read(), found);
  const missing = {
    status: 409,
    body: { error: "Set origin/HEAD before launching a worktree." },
  };
  git(w.root, "update-ref", "-d", "refs/remotes/origin/main");
  assert.deepEqual(await read(), missing);
  git(w.root, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  assert.deepEqual(await read(), missing);
});

test("A trigger refuses a bot that does not fit or is not in the project", async (t) => {
  const w = await world(t);
  const save = (change: Partial<Workflow>) =>
    w.post("workflows", {
      type: "save",
      workflow: { ...w.workflow, ...change },
    });
  const wrong = await save({ review: [uuid(3)] });
  assert.equal(wrong.status, 409);
  assert.match(wrong.body.error, /A pull request opens.*Bot 3/);
  assert.equal((await save({ fix: uuid(77) })).status, 409);
  assert.equal((await save({ sourceId: "/elsewhere" })).status, 403);
  assert.equal((await w.post("workflows", { type: "save" })).status, 400);
  assert.equal((await save({ fix: uuid(3) })).status, 200);
  assert.equal((await w.read()).workflows!.saved[0].fix, uuid(3));
  const { base } = (await w.get(`projects/${w.project.id}/start`)).body;
  assert.equal(base, "main");
});

test("A pull request from another branch is never the one of the task", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  w.write(request);
  w.openPull(request, { branch: "elsewhere" });
  await w.observe();
  assert.match(await noteOf(w), /Choose Open PR/);
  // The same branch name in a fork.
  w.openPull(request, { isCrossRepository: true });
  await w.observe();
  assert.match(await noteOf(w), /GitHub/);
  assert.equal(w.state.started.length, 1);
});

test("A planned implementer follows the workflow that the owner approved", async (t) => {
  const w = await world(t, automatic);
  const request = w.approved();
  w.state.agents.push({
    ...{ id: "before", tool: "paseo", provider: "codex", title: "Earlier" },
    ...{ parsableTitle: "", status: "running", reusable: false },
    ...{ updatedAt: new Date().toISOString(), cwd: w.root, path: w.root },
  });
  const created = await w.post("plans", {
    ...{ type: "create", request, condition: { type: "agent", id: "before" } },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.deepEqual((await w.read()).workflows!.runs, []);
  // What the owner approved stays.
  await w.post("workflows", {
    ...{ type: "save", workflow: { ...w.workflow, on: false } },
  });
  w.end("before");
  await w.observe();
  assert.equal(w.state.started.length, 1);
  assert.equal((await w.run()).id, request.requestId);
  w.write(request);
  await w.observe();
  assert.deepEqual(
    w.state.sent.map((s) => s.prompt),
    [request.workflow!.open!.prompt],
  );
  assert.deepEqual(await w.news(), ["agent-finished", "plan-started"]);
});
