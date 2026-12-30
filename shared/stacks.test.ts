import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type PR } from "./schema/pulls.ts";
import { above, below, stacks } from "./stacks.ts";

const pr = (
  number: number,
  branch: string,
  baseRefName: string,
  more: Partial<PR> = {},
): PR => ({
  number,
  title: "Change " + number,
  url: "https://github.com/example/app/pull/" + number,
  branch,
  baseRefName,
  isCrossRepository: false,
  review: "pending",
  ...more,
});
const numbers = (prs: PR[]) => stacks(prs).map((s) => s.map((p) => p.number));

const [one, two, three, four] = [
  pr(1, "one", "main"),
  pr(2, "two", "one"),
  pr(3, "three", "two"),
  pr(4, "four", "three"),
];

test("A stack is in merge order, whatever the order of the list", () => {
  const alone = pr(9, "nine", "main");
  assert.deepEqual(numbers([three, alone, one, four, two]), [
    [1, 2, 3, 4],
    [9],
  ]);
  assert.deepEqual(numbers([alone, four, three, two, one]), [
    [9],
    [1, 2, 3, 4],
  ]);
  assert.deepEqual(numbers([]), []);
});

test("A PR knows its neighbours, and one that is missing breaks the stack", () => {
  const all = [four, three, two, one];
  assert.equal(below(one, all), undefined);
  assert.equal(below(three, all), two);
  assert.deepEqual(above(three, all), [four]);
  assert.deepEqual(above(four, all), []);
  assert.deepEqual(numbers([four, three, one]), [[3, 4], [1]]);
});

test("The same branch name in a fork or another repository is not a stack", () => {
  const fork = { ...one, isCrossRepository: true };
  const unknown = { ...one, isCrossRepository: undefined };
  const elsewhere = { ...one, url: "https://github.com/example/web/pull/1" };
  for (const other of [fork, unknown, elsewhere])
    assert.deepEqual(numbers([other, two]), [[1], [2]]);
  const upper = { ...one, url: "https://github.com/Example/App/pull/1" };
  assert.deepEqual(numbers([two, upper]), [[1, 2]]);
  // A fork can still build on a branch of the repository.
  assert.deepEqual(numbers([{ ...two, isCrossRepository: true }, one]), [
    [1, 2],
  ]);
});

test("PRs do not build on one that merges a long-lived branch", () => {
  const release = pr(8, "develop", "main");
  const [a, b] = [pr(1, "a", "develop"), pr(2, "b", "develop")];
  const onA = pr(3, "c", "a");
  assert.deepEqual(numbers([a, b, release, onA]), [[1, 3], [2], [8]]);
  assert.equal(below(a, [a, release]), undefined);
  assert.deepEqual(above(release, [a, b, release]), []);
  // The default branch of the repository can have any name.
  const fromTrunk = pr(9, "trunk", "production");
  const change = pr(4, "d", "trunk", { intoDefault: true });
  assert.deepEqual(numbers([change, fromTrunk]), [[4], [9]]);
});

test("Two PRs can build on the same one", () => {
  const sibling = pr(5, "five", "one");
  const onTwo = pr(6, "six", "two");
  assert.deepEqual(numbers([onTwo, sibling, two, one]), [[1, 5, 2, 6]]);
  assert.deepEqual(above(one, [sibling, two, one]), [sibling, two]);
});

test("Branches that form a circle list each PR once", () => {
  const a = pr(1, "a", "b");
  const b = pr(2, "b", "a");
  const c = pr(3, "c", "a");
  const itself = pr(4, "d", "d");
  const groups = numbers([c, a, itself, b]);
  assert.deepEqual(
    groups.map((g) => [...g].sort()),
    [[1, 2, 3], [4]],
  );
});

test("A stack also works on a branch with another name on the code service", () => {
  const named = { ...one, remote: "fix/one" };
  const next = pr(2, "two", "fix/one");
  assert.equal(below(next, [named, next]), named);
  assert.equal(below(two, [named, two]), undefined);
  const main = pr(5, "one", "next", { remote: "main" });
  assert.equal(below(pr(6, "six", "main"), [main]), undefined);
});
