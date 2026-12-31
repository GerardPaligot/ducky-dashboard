import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countedStates,
  isAsBefore,
  ruleStateOf,
  seenIn,
  subjectsOf,
  together,
} from "./learned-rules.ts";
import { partHead } from "./parts.ts";
import { type RuleCount } from "./schema/learned-rules.ts";
import { profiles } from "./schema/profiles.ts";

// The mistake was in the first `count` of `of` pull requests.
const count = (count: number, of: number): RuleCount => ({
  pulls: Array.from({ length: of }, (_, i) => i + 1),
  comments: Array.from({ length: count }, (_, i) => ({ id: i, pull: i + 1 })),
});

const stateOf = (since: [number, number], before: [number, number] = [9, 50]) =>
  ruleStateOf({ since: count(...since), before: count(...before) });

test("A rule is judged from ten pull requests, and comes back from three returns", () => {
  assert.equal(stateOf([9, 9]), "early");
  assert.equal(stateOf([10, 10]), "back");
  assert.equal(stateOf([2, 10]), "less");
  assert.equal(stateOf([3, 10]), "back");
  assert.equal(stateOf([0, 10]), "never");
});

test("Half of the rate of before is less, and one more comes back", () => {
  // 10 of 50 before is 4 of 40.
  assert.equal(stateOf([4, 40], [10, 50]), "less");
  assert.equal(stateOf([5, 40], [10, 50]), "back");
  // Without a number from before, three returns are enough.
  assert.equal(stateOf([3, 100], [0, 0]), "back");
  assert.equal(stateOf([2, 10], [0, 0]), "less");
});

test("A rule that ended is in no other state", () => {
  const end = { at: "2026-01-01T00:00:00Z", why: "gone" as const };
  const back = { since: count(10, 10), before: count(1, 10) };
  assert.equal(ruleStateOf({ ...back, end }), "gone");
});

test("A rule can go away once its mistake comes as often as before", () => {
  assert.ok(isAsBefore(count(2, 10), count(10, 50)));
  assert.ok(!isAsBefore(count(2, 11), count(10, 50)));
  assert.ok(isAsBefore(count(3, 10), count(0, 0)));
});

test("Two comments in one pull request are one return, and one comment counts once", () => {
  const twice = together([
    { pulls: [1, 2], comments: [{ id: 1, pull: 1 }] },
    {
      pulls: [2, 3],
      comments: [
        { id: 1, pull: 1 },
        { id: 2, pull: 1 },
      ],
    },
  ]);
  assert.equal(twice.comments.length, 2);
  assert.deepEqual(seenIn(twice), { count: 1, of: 3 });
});

test("Each review that posts has a subject, and an Architect those of its prompt", () => {
  for (const { id, review } of profiles)
    assert.equal(subjectsOf(id).length, review === "posts" ? 1 : 0, id);
  assert.deepEqual(subjectsOf("architecture-reviewer"), ["architecture"]);
  assert.deepEqual(
    subjectsOf(
      "architecture-reviewer",
      `${partHead("simplicity")}\n${partHead("documentation")}`,
    ),
    ["simplicity", "documentation"],
  );
});

test("Each state has its number, also without a rule", () => {
  assert.deepEqual(countedStates(["back", "less", "back"]), {
    ...{ back: 2, early: 0, less: 1, never: 0, gone: 0 },
  });
});
