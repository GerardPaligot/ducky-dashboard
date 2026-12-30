import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Check } from "../shared/schema/checks.ts";
import { type Choice } from "../shared/schema/choices.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type Lesson, type RefusedRule } from "../shared/schema/lessons.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { createChoices } from "./choices.ts";
import { createCorrections } from "./corrections.ts";
import { openChoices } from "./storage/choices.ts";
import { openCorrections } from "./storage/corrections.ts";
import { type Stores } from "./storage/index.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectId = uuid(1);
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();

const advice = { do: "send", message: "Use green." } as const;

const answer = {
  ...{ kind: "ask", at: at(1), reason: "It changes the size." },
  ...{ question: "Is a big pot fine?", because: "scope", recommend: advice },
} as const;

const check = (events: object[], more: object = {}) =>
  ({
    ...{ requestId: uuid(10), head: "a".repeat(40), base: "main", at: at(0) },
    ...{ answer: { ...answer, ...more }, events },
  }) as unknown as Check;

const sent = (n: number, text: string, more: object = {}) => ({
  ...{ kind: "sent", at: at(n), to: "author", requestId: uuid(11), text },
  ...more,
});

// What the final check of a task without a pull request asks, and what the owner sends.
const judged = (n: number) => ({
  ...{ kind: "judged", at: at(n), requestId: uuid(12), answer: "ask" },
  ...{ reason: "Too few.", question: "Is it enough?" },
  recommend: { do: "send", message: "Count the pots." },
});

const question = (n: number) => ({
  ...{ kind: "question", at: at(n), because: "scope" },
  ...{ question: "Do the old ones count?", recommend: "Yes." },
});

const toAgent = (n: number, text: string) => ({
  ...{ kind: "sent", at: at(n), by: "you", requestId: uuid(51), text },
});

const idAt = (n: number) => `check:${uuid(10)}:${at(n)}`;

function open(checks: Check[] = [], isFinished = false) {
  const state = {
    checks,
    completions: [] as Completion[],
    lessons: [] as Lesson[],
    refused: [] as RefusedRule[],
    // The one that wrote the rules of a lesson.
    writer: undefined as Run | undefined,
  };
  const run = () =>
    ({
      ...{ id: uuid(20), projectId, title: "A private title" },
      ...{ state: { kind: "running" }, pull: { number: 7 } },
      ...{ checks: state.checks, dismissed: isFinished || undefined },
    }) as unknown as Run;
  const choices = openChoices(":memory:");
  const marks = openCorrections(":memory:");
  const stores = {
    ...{ choices, corrections: marks },
    workflows: {
      since: () => [run()],
      run: (id: string) => (id === uuid(20) ? run() : state.writer),
    },
    designs: { all: () => [], ofWork: () => undefined },
    completions: {
      list: () => state.completions,
      get: (id: string) => state.completions.find((c) => c.id === id),
    },
    roadmaps: { list: () => [] },
    lessons: { of: () => state.lessons, refusedOf: () => state.refused },
  } as unknown as Stores;
  const made = createChoices(stores);
  const engine = createCorrections(made, stores);
  return {
    ...{ choices, engine, made, state },
    said: () => engine.shown(projectId).map((c) => c.said),
    given: () => engine.forPrompt(projectId).map((c) => c.said),
  };
}

const choice = (i: number, more: Partial<Choice> = {}) => ({
  ...{ id: `design:${uuid(100 + i)}`, projectId, at: at(20 + i) },
  ...{ kind: "design" as const, asked: "One?", said: `Word ${i}` },
  ...{ click: false, ...more },
});

test("What the owner wrote to change the work of a bot is a correction, also in work that goes on", () => {
  const c = open([
    check([sent(2, "Make it red."), { ...sent(3, "Again."), kind: "again" }]),
  ]);
  c.choices.add([choice(1, { said: "Use two tables." })]);
  c.state.completions = [
    {
      ...{ id: uuid(50), projectId, title: "A private title" },
      events: [judged(4), toAgent(5, "Two.")],
    } as unknown as Completion,
  ];
  assert.deepEqual(c.said().toSorted(), [
    ...["Again.", "Make it red.", "Two.", "Use two tables."],
  ]);
  // The task finds it by the launch of its agent, and reads no other work.
  const inTask = (id: string) =>
    c.engine.shown(projectId, [id]).map((x) => [x.said, x.runId]);
  assert.deepEqual(inTask(uuid(50)), [["Two.", uuid(50)]]);
  assert.deepEqual(inTask(uuid(20)).toSorted(), [
    ["Again.", uuid(20)],
    ["Make it red.", uuid(20)],
  ]);
  assert.deepEqual(inTask(uuid(99)), []);
  assert.deepEqual(c.engine.shown(uuid(2), [uuid(20), uuid(50)]), []);
  // The principles do not get work that goes on.
  assert.deepEqual(c.made.madeIn(projectId, []), []);
});

test("A recommendation sent as it is, and an answer to the question of an agent, are no corrections", () => {
  const c = open();
  const completion = {
    ...{ id: uuid(50), projectId, title: "A private title" },
    events: [
      ...[judged(1), toAgent(2, "Count the pots."), judged(3)],
      ...[toAgent(4, "Count the pots and the seeds."), question(5)],
      ...[toAgent(6, "Yes, the old ones count too.")],
      { kind: "over", at: at(7), reason: "Done." },
    ],
  } as unknown as Completion;
  c.state.completions = [completion];
  assert.deepEqual(c.said(), ["Count the pots and the seeds."]);
  // Also once the principles have a copy of each one.
  c.made.collect(projectId, []);
  assert.equal(c.choices.of(projectId).length, 3);
  assert.deepEqual(c.said(), ["Count the pots and the seeds."]);
  assert.deepEqual(c.given(), ["Count the pots and the seeds."]);
});

test("A click, the words of the Chief of Staff and a refused plan are no corrections", () => {
  const c = open([
    check([sent(2, "Use green."), sent(3, "Its words.", { talk: true })]),
  ]);
  c.choices.add([
    choice(1, { id: "plan:a", kind: "plan", said: "No. Too early." }),
    choice(2, { id: "design:b", click: true }),
  ]);
  assert.deepEqual(c.said(), []);
});

test("A correction stays after the conversation changed the answer, and the principles still get nothing", () => {
  const events = [
    sent(2, "Make it red."),
    { ...sent(3, "Measure it."), kind: "again" },
    sent(4, "Its words.", { talk: true }),
  ];
  const c = open([check(events, { talk: true })], true);
  assert.deepEqual(c.said(), ["Measure it.", "Make it red."]);
  const [first] = c.engine.forPrompt(projectId);
  assert.deepEqual([first.id, first.asked], [idAt(2), undefined]);
  c.made.collect(projectId, []);
  assert.deepEqual(c.made.madeIn(projectId, []), []);
  assert.deepEqual(c.made.forPrompt(projectId), []);
});

test("One that is aside for a test goes to no agent, until the owner chooses Never again", () => {
  const c = open();
  c.choices.add(
    Array.from({ length: 9 }, (_, i) =>
      choice(i, { id: "check:" + i, kind: "check" }),
    ),
  );
  assert.equal(c.made.setAside(projectId), 3);
  const kept = c.choices.of(projectId).find((x) => x.use === "kept")!;
  assert.equal(c.given().length, 6);
  assert.ok(!c.given().includes(kept.said));
  assert.ok(!c.engine.known(projectId).has(kept.id));
  assert.equal(c.engine.setNever(projectId, kept.id, true).status, 200);
  assert.ok(c.given().includes(kept.said));
  assert.notEqual(
    c.choices.of(projectId).find((x) => x.id === kept.id)!.use,
    "kept",
  );
});

test("Ducky keeps nothing aside that an agent read, or will always read", () => {
  const c = open();
  c.choices.add(
    Array.from({ length: 9 }, (_, i) =>
      choice(i, { id: "check:" + i, kind: "check" }),
    ),
  );
  c.engine.setNever(projectId, "check:0", true);
  c.given();
  assert.equal(c.made.setAside(projectId), 0);
});

test("The latest hundred are read, and one with Never again always is", () => {
  const c = open();
  c.choices.add(Array.from({ length: 120 }, (_, i) => choice(i)));
  c.engine.setNever(projectId, choice(3).id, true);
  const given = c.given();
  assert.equal(given.length, 101);
  assert.equal(given[0], "Word 3");
  assert.equal(given[1], "Word 20");
});

const lesson = (
  corrected: string[],
  state: object,
  answer: "accepted" | "refused" = "accepted",
) =>
  ({
    ...{ id: uuid(70), projectId, createdAt: at(30), pulls: [], state },
    rules: [
      {
        ...{ id: uuid(71), type: "add", how: "test", text: "x", file: "a.ts" },
        ...{ answer, comments: [] },
        corrections: corrected.map((id) => ({ id, at: at(1) })),
      },
    ],
  }) as unknown as Lesson;

test("A correction with a rule is used, and Never again brings back only a refused one", () => {
  const c = open();
  c.choices.add([choice(1), choice(2), choice(3)]);
  const [one, two] = [choice(1).id, choice(2).id];
  c.state.lessons = [
    lesson([one], { kind: "applied", at: at(40), launch: uuid(80) }),
  ];
  c.state.refused = [
    { corrections: [{ id: two, at: at(2) }] } as unknown as RefusedRule,
  ];
  assert.deepEqual(c.given(), ["Word 3"]);
  assert.equal(c.engine.shown(projectId).find((x) => x.id === one)!.used, true);
  assert.equal(c.engine.setNever(projectId, one, true).status, 409);
  assert.equal(c.engine.setNever(projectId, "check:gone", true).status, 404);
  c.engine.setNever(projectId, two, true);
  assert.deepEqual(c.given(), ["Word 2", "Word 3"]);
  c.engine.setNever(projectId, two, false);
  assert.deepEqual(c.given(), ["Word 3"]);
  // The owner closed the rules before a pull request had them.
  c.state.lessons = [
    lesson([one], { kind: "closed", at: at(40), launch: uuid(80) }),
  ];
  c.state.writer = {} as Run;
  assert.deepEqual(c.given(), ["Word 1", "Word 3"]);
  c.state.writer = { pull: { number: 7 } } as Run;
  assert.deepEqual(c.given(), ["Word 3"]);
  // Only proposed, so nothing prevents the mistake yet.
  c.state.lessons = [lesson([one], { kind: "proposed", at: at(40) })];
  assert.deepEqual(c.given(), ["Word 1", "Word 3"]);
});

test("Two corrections are enough when one is new, and one with Never again is", () => {
  const c = open();
  const enough = (since?: string) => c.engine.areEnough(projectId, since);
  c.choices.add([choice(1)]);
  assert.equal(enough(), false);
  c.choices.add([choice(2)]);
  assert.equal(enough(), true);
  assert.equal(enough(at(22)), false);
  assert.equal(enough(at(21)), true);
  c.engine.setNever(projectId, choice(1).id, true);
  assert.equal(enough(at(50)), true);
});
