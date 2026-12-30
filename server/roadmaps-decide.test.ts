import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type StepState } from "../shared/schema/roadmaps.ts";
import { type Run, type RunState } from "../shared/schema/workflows.ts";
import {
  asksForPull,
  decideStep,
  hasFinished,
  type StepFacts,
  type StepPull,
  whilePaused,
} from "./roadmaps-decide.ts";
import { type Turn } from "./workflows-types.ts";

const at = "2030-01-01T00:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const url = "https://github.com/example/app/pull/7";

// The run of a step, at this state.
const runAt = (state: RunState, more: Partial<Run> = {}): Run => ({
  ...{ id, projectId: id, title: "Task", createdAt: at, next: {}, state },
  ...more,
});

const waiting = (more: Partial<Extract<RunState, { kind: "waiting" }>>) =>
  runAt({ kind: "waiting", step: "code", ...more });

const askedBy = (answer: "ask" | "merge"): Run =>
  runAt(
    { kind: "ready", at },
    {
      checks: [
        {
          ...{ requestId: id, head: "a".repeat(40), base: "main", at },
          answer: { kind: answer, at, reason: "Because.", question: "Which?" },
          events: [],
        },
      ],
    },
  );

const facts = (more: Partial<StepFacts> = {}): StepFacts => ({
  ...{ now: Date.parse(at), startedAt: Date.parse(at) },
  ...{ step: { state: { kind: "working" } }, turn: { kind: "working" } },
  ...{ ending: undefined, wasAsked: false },
  ...{ waited: { finished: false, merged: false }, needsMerge: false },
  ...more,
});

const pullAt = (state: "OPEN" | "CLOSED" | "MERGED"): StepPull => ({
  kind: "read",
  found: { number: 7, url, state },
});

const none: StepPull = { kind: "read" };
const done: Turn = { kind: "done", rested: true };
const late: Turn = { kind: "done", rested: false };
const unsure: Turn = { kind: "unsure", rested: true, note: "Nobody can tell." };
const lost: Turn = { kind: "lost", reason: "The agent failed." };
const hidden: Turn = {
  ...{ kind: "lost", reason: "The tool hides it." },
  hidden: { kind: "checking", reason: "The tool hides it." },
};
const held = (reason: string, told?: true): StepState => ({
  ...{ kind: "held", reason, told },
});

// What a step becomes, in the order in which the facts count.
const cases: [string, Partial<StepFacts>, StepPull, StepState, true?][] = [
  [
    "keeps its state while nobody answers",
    { turn: lost, step: { state: { kind: "review" } } },
    { kind: "unread" },
    { kind: "review" },
  ],
  [
    "says that a limit holds the questions back",
    { turn: done, step: { state: { kind: "review" } } },
    { kind: "unread", note: "Later." },
    { kind: "review", note: "Later." },
    true,
  ],
  [
    "keeps why it needs the owner under a limit",
    { turn: lost, step: { state: held("Read it.") } },
    { kind: "unread", note: "Later." },
    held("Read it."),
  ],
  [
    "is done after a merge",
    { turn: lost },
    pullAt("MERGED"),
    { kind: "done" },
    true,
  ],
  [
    "is done once its branch is merged here",
    { here: "done", turn: lost },
    { kind: "not asked" },
    { kind: "done" },
    true,
  ],
  [
    "needs the owner after a close",
    { turn: lost },
    pullAt("CLOSED"),
    held("#7 was closed without a merge."),
  ],
  [
    "needs the owner for a question of its agent",
    {
      ending: { kind: "needsYou", reason: "Which?" },
      turn: done,
      wasAsked: true,
    },
    pullAt("OPEN"),
    held("Which?", true),
  ],
  [
    "is done when its agent found nothing to change",
    { ending: { kind: "finished" }, turn: done },
    none,
    { kind: "done" },
    true,
  ],
  [
    "is done without a change when another step starts from its code",
    { ending: { kind: "finished" }, turn: done, needsMerge: true },
    none,
    { kind: "done" },
    true,
  ],
  [
    "needs a merge that another step waits for",
    {
      ...{ ending: { kind: "finished" }, turn: done, needsMerge: true },
      waited: { finished: false, merged: true },
    },
    none,
    held(
      "Its agent opened no pull request, and another step waits for its merge. Read its answer, then open the pull request.",
    ),
    true,
  ],
  [
    "needs the owner when its workflow stopped",
    { run: runAt({ kind: "stopped", step: "fix", reason: "Too long." }) },
    { kind: "not asked" },
    held("Too long.", true),
  ],
  [
    "needs the owner when its workflow does",
    { run: waiting({ you: true, note: "Choose." }) },
    { kind: "not asked" },
    held("Choose.", true),
  ],
  [
    "needs the owner when the project of its workflow is missing",
    { run: waiting({ project: "missing" }) },
    { kind: "not asked" },
    held("Its workflow waits for you.", true),
  ],
  [
    "works while its workflow is at the code",
    { run: waiting({ note: "CI." }) },
    { kind: "not asked" },
    { kind: "working", note: "CI." },
  ],
  [
    "is in review after that",
    { run: waiting({ step: "review" }) },
    { kind: "not asked" },
    { kind: "review", note: undefined },
  ],
  [
    "needs the owner when its final check does",
    { run: askedBy("ask") },
    pullAt("OPEN"),
    held("Which?", true),
  ],
  [
    "is ready on this Mac",
    { run: askedBy("merge"), here: "open" },
    { kind: "not asked" },
    { kind: "ready", here: true },
  ],
  [
    "works again after the check of its result",
    { ending: { kind: "open" }, turn: done },
    none,
    { kind: "working" },
    true,
  ],
  [
    "works before its turn is known",
    { turn: { kind: "none" } },
    none,
    { kind: "working" },
  ],
  [
    "works with its agent",
    { turn: { kind: "working", note: "It asks." } },
    pullAt("OPEN"),
    { kind: "working", note: "It asks." },
  ],
  [
    "works while its tool hides it",
    { turn: hidden },
    none,
    { kind: "working", note: "The tool hides it." },
  ],
  [
    "is ready with its pull request",
    { turn: lost },
    pullAt("OPEN"),
    { kind: "ready" },
  ],
  [
    "is not ready for a step that waits for its end",
    { turn: lost, waited: { finished: true, merged: false } },
    pullAt("OPEN"),
    held("The agent failed."),
  ],
  [
    "needs the owner when its agent failed",
    { turn: lost },
    none,
    held("The agent failed."),
  ],
  [
    "waits for a late pull request",
    { turn: late },
    none,
    { kind: "working" },
    true,
  ],
  [
    "needs the owner when nobody knows how it ended",
    { turn: unsure },
    none,
    held("Nobody can tell."),
  ],
  [
    "needs the owner when its workflow ended before the work",
    { here: "open", turn: done, wasAsked: true },
    { kind: "not asked" },
    held(
      "Its workflow was stopped before the end of the work. Read the answer of its agent.",
    ),
  ],
  [
    "needs the owner when a step waits for the merge of its branch",
    { here: "open", turn: done, needsMerge: true },
    { kind: "not asked" },
    held(
      "Its workflow was stopped, and another step waits for the merge of its branch. Read the answer of its agent.",
    ),
    true,
  ],
  ["is done with its agent", { turn: done }, none, { kind: "done" }, true],
  [
    "needs the owner without a word of its agent",
    { turn: done, wasAsked: true },
    none,
    held(
      "Its agent opened no pull request, and did not say that it finished. Read its answer.",
    ),
  ],
];

for (const [name, more, pull, state, finished] of cases)
  test(`A step ${name}`, () => {
    const next = decideStep(facts(more), pull);
    assert.deepEqual(next.state, state);
    assert.equal(next.finished, finished);
  });

test("A step without a workflow needs the owner once its agent works for more than 4 hours", () => {
  const now = Date.parse(at);
  const hours = (count: number) => now - count * 3_600_000;
  const at4 = held("Its agent did not end after 4 hours. Check it.");
  const works = { kind: "working" } as const;
  const stateOf = (more: Partial<StepFacts>) =>
    decideStep(facts({ now, startedAt: hours(5), ...more }), none).state;
  assert.deepEqual(stateOf({}), at4);
  assert.equal(stateOf({ startedAt: hours(4) }).kind, "working");
  // The same after the owner dismissed its workflow.
  assert.deepEqual(stateOf({ run: { ...waiting({}), dismissed: true } }), at4);
  // It waits for the owner, its workflow says it, or it ended.
  assert.equal(stateOf({ waitsForYou: true }).kind, "working");
  assert.equal(stateOf({ run: waiting({}) }).kind, "working");
  assert.deepEqual(stateOf({ turn: late }), works);
  // What Ducky cannot check has a time of its own.
  const unread = { ...works, unread: true as const };
  assert.equal(stateOf({ turn: unread }).kind, "working");
  // It goes on by itself.
  const step = { state: at4 };
  assert.deepEqual(stateOf({ step, turn: done }), { kind: "done" });
});

test("The pull request of a step stays known, and says that its agent finished", () => {
  const known = { number: 5, url };
  const step = { state: { kind: "working" as const }, pull: known };
  assert.deepEqual(decideStep(facts({ step }), none).pull, known);
  const asked = facts({ step, turn: done, wasAsked: true });
  const next = decideStep(asked, pullAt("OPEN"));
  assert.deepEqual(next.pull, { number: 7, url });
  assert.equal(next.finished, true);
});

test("The end of the agent of a step comes from what happened, and stays", () => {
  const ends: Partial<StepFacts>[] = [
    { step: { state: { kind: "working" }, finished: true }, wasAsked: true },
    { run: { ...waiting({}), done: ["code"] } },
    { ending: { kind: "finished" }, wasAsked: true },
    { turn: done },
  ];
  for (const more of ends) assert.equal(hasFinished(facts(more)), true);
  assert.equal(hasFinished(facts()), undefined);
  assert.equal(hasFinished(facts({ turn: done, wasAsked: true })), undefined);
});

test("Ducky asks for a pull request only once there can be one", () => {
  const pull = { number: 5, url };
  assert.equal(asksForPull(facts()), false);
  assert.equal(asksForPull(facts({ here: "open", turn: done })), false);
  const asking: Partial<StepFacts>[] = [
    { turn: lost },
    { step: { state: { kind: "working" }, finished: true } },
    { step: { state: { kind: "working" }, pull } },
    { run: { ...waiting({}), pull } },
  ];
  for (const more of asking) assert.equal(asksForPull(facts(more)), true);
});

test("A pause says so on a step at work, and hides no question", () => {
  const note = "Code is paused.";
  const paused = whilePaused(facts({ turn: done }), note);
  assert.deepEqual(paused.state, { kind: "working", note });
  assert.equal(paused.finished, true);
  const step = { state: held("Read it.") };
  assert.deepEqual(whilePaused(facts({ step }), note).state, step.state);
});
