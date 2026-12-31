import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type After, type StepState } from "./schema/roadmaps.ts";
import {
  afterOf,
  cleanAlongside,
  doneOf,
  openSplitTasks,
  openTaskOf,
  problemsOf,
  progressOf,
  takingSplits,
  textOf,
  uncovered,
} from "./splits.ts";

const part = (
  key: string,
  covers: number[] = [],
  more: { alongside?: string; state?: StepState } = {},
) => ({
  ...{ key, taskId: "work:" + key, title: "Part " + key, goal: "Goal " + key },
  criteria: [{ text: "It works " + key, covers }],
  notIncluded: ["Not " + key],
  after: [] as After,
  state: { kind: "waiting" } as StepState,
  ...more,
});

const beside = "Other files.";
const left = { state: { kind: "left" } as StepState };
const done = { state: { kind: "done" } as StepState };
const waitsOf = (parts: ReturnType<typeof part>[]) =>
  afterOf(parts).map((p) => p.after.map((a) => a.step).join());

test("Each part waits for the merge of all those just before it", () => {
  const four = ["a", "b", "c", "d"].map((key) => part(key));
  assert.deepEqual(waitsOf(four), ["", "a", "b", "c"]);
  assert.equal(afterOf(four)[1].after[0].until, "merged");
  four[1].alongside = beside;
  assert.deepEqual(waitsOf(four), ["", "", "a,b", "c"]);
  // Two at most.
  four[2].alongside = beside;
  assert.deepEqual(waitsOf(four), ["", "", "a,b", "c"]);
});

test("A part that is left out holds nobody back", () => {
  const parts = [part("a"), part("b", [], left), part("c")];
  assert.deepEqual(waitsOf(parts), ["", "", "a"]);
  assert.deepEqual(waitsOf([part("a", [], left), part("b")]), ["", ""]);
});

test("Only the two neighbours that the Architect named run together", () => {
  const [a, b, c] = ["a", "b", "c"].map((key) =>
    part(key, [], { alongside: beside }),
  );
  const names = (parts: { alongside?: string; key: string }[]) =>
    parts.filter((p) => p.alongside).map((p) => p.key);
  // The first one, and the third of a group.
  assert.deepEqual(names(cleanAlongside([a, b, c])), ["b"]);
  const before = [part("a"), part("b"), c];
  assert.deepEqual(names(cleanAlongside(before)), ["c"]);
  assert.deepEqual(names(cleanAlongside([before[0], c], before)), []);
  assert.deepEqual(
    names(cleanAlongside([before[1], before[0], c], before)),
    [],
  );
  // The one before it was left out.
  assert.deepEqual(
    names(cleanAlongside([before[0], part("b", [], left), c])),
    [],
  );
});

test("A proposal names every problem at once", () => {
  const split = {
    title: "Whole",
    criteria: [1, 2, 3].map((n) => ({ n, text: "Criterion " + n })),
  };
  const good = { goal: "All", parts: [part("a", [1, 2]), part("b", [3])] };
  assert.deepEqual(problemsOf(split, good), []);
  assert.deepEqual(
    problemsOf(split, {
      parts: [part("a", [1, 9], { alongside: beside }), part("b", [3])],
    }),
    [
      "The goal of the whole task is missing. Say in 1 to 600 characters what must be true once the whole task is done.",
      "“Part a” names criteria that the task does not have: 9.",
      "No sub task has criterion 2: Criterion 2",
      "“Part a” is the first one, so it cannot run beside the one before it.",
    ],
  );
  const three = ["a", "b", "c"].map((key, i) =>
    part(key, [i + 1], i ? { alongside: beside } : {}),
  );
  assert.match(problemsOf(split, { goal: "All", parts: three })[0], /“Part c”/);
  for (const parts of [
    [part("a", [1, 2, 3])],
    Array(6).fill(part("a", [1, 2, 3])),
  ])
    assert.match(problemsOf(split, { goal: "All", parts })[0], /2 to 5 sub/);
  // The owner saw those that are left out.
  assert.deepEqual(
    problemsOf(
      split,
      { goal: "All", parts: [part("a"), part("b")] },
      { forgotten: false },
    ),
    [],
  );
  const long = { ...part("a", [1, 2, 3]), goal: "x".repeat(4096) };
  const [first] = problemsOf(split, { goal: "All", parts: [long, part("b")] });
  const excess = textOf({ ...split, goal: "All", parts: [long] }, long).length;
  assert.match(first, /“Part a” is \d+ characters too long/);
  assert.ok(excess > 4096);
});

test("The text of a part names the whole task and the others", () => {
  const parts = [part("a"), part("b", [], left), part("c")];
  const text = textOf({ title: "Whole", goal: "All of it", parts }, parts[0]);
  assert.match(text, /^Goal a\n/);
  const order = ["It works a", "Not a", "Whole", "All of it", "Part c: Goal c"];
  assert.deepEqual(
    order.map((words) => text.indexOf(words)).toSorted((x, y) => x - y),
    order.map((words) => text.indexOf(words)),
  );
  assert.ok(order.every((words) => text.includes(words)));
  assert.doesNotMatch(text, /Part b|Part a/);
  assert.match(text, /The product must work after this merge\.$/);
});

test("The progress leaves out what the owner left out", () => {
  const parts = [part("a", [1], done), part("b", [2], left), part("c", [3])];
  assert.deepEqual(doneOf({ parts }), { done: 1, all: 2 });
  assert.equal(progressOf({ parts }), "1 of 2 done");
  const criteria = [1, 2, 3].map((n) => ({ n, text: "" }));
  assert.deepEqual(
    uncovered({ criteria, parts }).map((c) => c.n),
    [2],
  );
});

test("Parts that follow each other are one open task", () => {
  const split = {
    ...{ taskId: "whole", state: { kind: "running" as const } },
    parts: [part("a", [], done), part("b", [], { alongside: beside })],
  };
  assert.deepEqual(openSplitTasks([split]), ["whole"]);
  assert.deepEqual(
    openSplitTasks([{ ...split, parts: [part("a", [], done)] }]),
    [],
  );
  assert.deepEqual(openSplitTasks([{ ...split, state: { kind: "over" } }]), []);
  assert.equal(openTaskOf("work:a", [split]), "whole");
  assert.equal(openTaskOf("work:b", [split]), "work:b");
  assert.equal(openTaskOf("other", [split]), "other");
});

test("A split takes its task until its sub tasks are over", () => {
  const kinds = ["research", "proposed", "running", "ending", "over"];
  const splits = kinds.map((kind) => ({ state: { kind } }));
  assert.deepEqual(
    takingSplits(splits).map((s) => s.state.kind),
    ["research", "proposed", "running"],
  );
});
