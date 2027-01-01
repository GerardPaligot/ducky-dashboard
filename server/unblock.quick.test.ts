import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { backText, longestSaid, noChief } from "../shared/blocked.ts";
import { type Block } from "../shared/schema/blocks.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Roadmap } from "../shared/schema/roadmaps.ts";
import { type Run, type Workflow } from "../shared/schema/workflows.ts";
import { type AnswerRules, whyOwnerAnswers } from "./blocks.ts";
import { pending } from "./turns.ts";
import {
  endOf,
  hasMoved,
  isUnclear,
  noAnswerReason,
  openAgain,
  usableAnswer,
} from "./unblock-facts.ts";
import { decide } from "./workflows-decide.ts";
import { type Facts, type Turn } from "./workflows-types.ts";

const at = "2026-03-10T10:00:00.000Z";
const run = {
  ...{ id: "launch", projectId: "app", taskId: "example/app#1" },
  ...{ createdAt: at, next: {}, state: { kind: "waiting", step: "open" } },
} as unknown as Run;
const sourceId = "/app";

const planOf = (kind: Roadmap["state"]["kind"], requestId = run.id) =>
  ({ state: { kind }, steps: [{ launch: { requestId } }] }) as Roadmap;

const isOff =
  "The workflow of this project is off, so the Chief of Staff answers no agent.";

const rules: AnswerRules = {
  ...{ by: "lead", sourceId, roadmaps: [planOf("running")] },
  bots: [{ id: "chief", kind: "chief", sourceId }] as Bot[],
  workflows: [{ sourceId, on: true }] as Workflow[],
};

for (const [name, change, why] of [
  ["the plan of the task is at work", {}, undefined],
  ["the task has no plan", { roadmaps: [] }, undefined],
  [
    "only another plan is stopped",
    { roadmaps: [planOf("stopped", "other")] },
    undefined,
  ],
  [
    "the plan is stopped",
    { roadmaps: [planOf("stopped")] },
    "The plan of this task is not at work any more, so the Chief of Staff answers no agent.",
  ],
  [
    "the workflow of the project is off",
    { workflows: [{ sourceId, on: false }] as Workflow[] },
    isOff,
  ],
  ["the project has no Chief of Staff", { bots: [] }, noChief],
  ["nobody knows the project", { sourceId: undefined }, isOff],
  [
    "the owner answers",
    { by: "you" },
    "You answer the blocked agents of this project.",
  ],
  [
    "the owner still has their time",
    { by: "later" },
    "You answer the blocked agents of this project.",
  ],
] satisfies [string, Partial<AnswerRules>, string | undefined][])
  test(`Who answers a blocked agent when ${name}`, () => {
    assert.equal(whyOwnerAnswers(run, { ...rules, ...change }), why);
  });

test("The Chief of Staff answers only work with a task, and after the time of the owner", () => {
  assert.equal(
    whyOwnerAnswers({ ...run, taskId: undefined }, rules),
    "This work has no task, so the Chief of Staff answers no agent.",
  );
  const block = (passed?: string) =>
    ({
      ...run,
      blocks: [{ events: [], later: { until: at, passed } }],
    }) as unknown as Run;
  const later = { ...rules, by: "later" as const };
  assert.equal(whyOwnerAnswers(block(at), later), undefined);
  assert.ok(whyOwnerAnswers(block(), later));
});

test("The owner is asked with the reason when a look ends without an answer", () => {
  const none = "The Chief of Staff gave no answer. ";
  for (const [turn, reason] of [
    [{ kind: "done", rested: true }, "Its agent ended without one."],
    [{ kind: "lost", reason: "The agent failed." }, "The agent failed."],
    [{ kind: "lost", reason: "It is gone.", gone: true }, "It is gone."],
    [
      { kind: "unsure", rested: true, note: "Nobody can tell." },
      "Nobody can tell.",
    ],
  ] satisfies [Turn, string][])
    assert.equal(noAnswerReason(turn), none + reason);
});

test("Somebody can answer only a whole text that is neither empty nor too long", () => {
  const read = (text: string, whole = true) =>
    usableAnswer({ text, whole }, false);
  assert.equal(read("Which name?"), "Which name?");
  assert.equal(read("a".repeat(longestSaid))?.length, longestSaid);
  for (const text of ["", " \n", "a".repeat(longestSaid + 1)])
    assert.equal(read(text), undefined);
  assert.equal(read("Which name?", false), undefined);
});

test("An agent that only has to go on needs no whole text", () => {
  const read = (text?: string) => usableAnswer({ text, whole: false }, true);
  assert.equal(read("Out of memory."), "Out of memory.");
  assert.equal(read(), "");
  const long = read("a".repeat(longestSaid) + "the end")!;
  assert.equal(long.length, longestSaid);
  assert.match(long, /^…a+the end$/);
});

test("Only an agent at rest, or with a question inside its turn, is blocked", () => {
  const blocked = (turn: Turn) => {
    const next = pending(run, "open", turn);
    assert.ok(next);
    return next.blocked;
  };
  // Somebody stopped it.
  assert.equal(
    blocked({ kind: "lost", reason: "The agent was stopped." }),
    undefined,
  );
  assert.equal(
    blocked({ kind: "lost", reason: "The agent failed.", failed: true }),
    "open",
  );
  // It waits for a permission.
  const note = "It waits for you.";
  assert.equal(blocked({ kind: "working", note }), undefined);
  const asks = { id: "1", text: "Which?", questions: ["Which?"] };
  assert.equal(blocked({ kind: "working", note, asks }), "open");
});

test("A pull request that the owner closed ends a question, and blocks nobody", () => {
  const pull = { number: 7, url: "", state: "CLOSED" as const };
  const facts = { now: Date.parse(at), pull, turns: {} } as Facts;
  const { decision } = decide(run, facts);
  const reason = "#7 was closed without a merge.";
  assert.deepEqual(decision, {
    ...{ kind: "stopped", step: "open", reason, closed: true },
  });
  assert.deepEqual(endOf(decision, facts, "open"), { how: "ended", reason });
  // Nothing was left to do after it.
  const over = { kind: "over" as const, step: "final" as const, reason };
  assert.deepEqual(endOf(over, facts, "final"), { how: "ended", reason });
  const merged: Facts = { ...facts, pull: { ...pull, state: "MERGED" } };
  assert.deepEqual(endOf(over, merged, "final"), { how: "on" });
});

const later = (minutes: number) =>
  new Date(Date.parse(at) + minutes * 60_000).toISOString();

const block = {
  ...{ id: "block", step: "code", agentId: "one", updatedAt: at, at },
  ...{ said: "Done.", why: "No work.", events: [] },
} as Block;

test("Only a message that Ducky sent after a block, or after its last return, ends it", () => {
  const sent = (minutes: number) => ({ createdAt: later(minutes) });
  assert.equal(hasMoved(block, []), false);
  assert.equal(hasMoved(block, [undefined, sent(-1)]), false);
  assert.equal(hasMoved(block, [sent(0)]), false);
  assert.equal(hasMoved(block, [sent(-1), sent(1)]), true);
  const back = { times: 1, at: later(5) };
  assert.equal(hasMoved({ ...block, back }, [sent(1)]), false);
  assert.equal(hasMoved({ ...block, back }, [sent(6)]), true);
});

test("Nothing is clear about a block while Git or the code service is silent", () => {
  const facts = { now: Date.parse(at), turns: {}, reviews: [] } as never;
  const unclear = (more: Partial<Facts>) =>
    isUnclear(Object.assign({}, facts, more), "code");
  assert.equal(unclear({}), false);
  const silent = "unread" as const;
  for (const more of [
    { pull: silent },
    { unclear: silent },
    { work: silent },
    { here: silent },
    { findings: silent },
    { changes: silent },
    { local: { findings: [], behind: silent } },
    { local: { findings: [], ready: silent } },
    { local: { findings: [], tree: silent } },
  ] satisfies Partial<Facts>[])
    assert.equal(unclear(more), true, JSON.stringify(more));
  assert.equal(unclear({ local: { findings: [], behind: true } }), false);
});

test("A block that comes back twice is one question with the number, and keeps what was answered", () => {
  const over = { kind: "over" as const, at, how: "ended" as const };
  const sent = {
    ...{ kind: "sent" as const, at, by: "lead" as const, text: "Go." },
    requestId: "00000000-0000-4000-8000-000000000001",
  };
  const first: Block = {
    ...block,
    ...{ failed: true, later: { until: at } },
    answer: {
      at,
      answers: [
        { answer: "answer", question: "Which?", message: "Go.", reason: "So." },
      ],
    },
    events: [sent, over],
  };
  const now = (minutes: number) => ({
    ...{ at: later(minutes), updatedAt: later(1), why: "Still no work." },
    place: "open" as const,
  });
  const once = openAgain(first, now(5));
  const twice = openAgain({ ...once, events: [...once.events, over] }, now(9));
  assert.deepEqual(twice.events, [
    sent,
    { kind: "asked", at: later(9), reason: backText(2) },
  ]);
  assert.deepEqual(twice.back, { times: 2, at: later(9) });
  assert.deepEqual(
    [twice.id, twice.at, twice.answer, twice.place, twice.why],
    [first.id, first.at, first.answer, "open", "Still no work."],
  );
  assert.deepEqual([twice.failed, twice.later], [undefined, undefined]);
  assert.match(backText(1), /^This block came back once, and its agent did/);
  assert.match(backText(3), /^This block came back 3 times, /);
});
