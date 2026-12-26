import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeRefusal } from "./merge.ts";
import { type PR } from "./schema/pulls.ts";

const ready: PR = {
  number: 7,
  title: "Sample change",
  url: "https://github.com/example/app/pull/7",
  branch: "topic",
  baseRefName: "main",
  mine: true,
  ci: "passed",
  review: "approved",
  mergeState: "allowed",
};

test("A ready pull request has no reason, with or without a review", () => {
  assert.equal(mergeRefusal(ready), undefined);
  for (const review of ["pending", "requested", "unknown"] as const)
    assert.equal(mergeRefusal({ ...ready, review }), undefined);
});

test("Each problem has its reason, and the first one wins", () => {
  // In the order of the reasons. Each also applies the problems after it.
  const problems: [Partial<PR>, string][] = [
    [{ mine: false }, "Ducky only merges your own pull requests"],
    [{ draft: true }, "It is a draft"],
    [{ conflicts: true }, "It has conflicts"],
    [{ review: "changes" }, "Changes requested"],
    [{ ci: "failed" }, "CI failed"],
  ];
  problems.forEach(([problem, reason], i) => {
    assert.equal(mergeRefusal({ ...ready, ...problem }), reason);
    const later = problems.slice(i).map(([p]) => p);
    const all = Object.assign({}, ready, { mergeState: "blocked" }, ...later);
    assert.equal(mergeRefusal(all, { number: 6 }), reason);
  });
});

test("Only a CI that passed is enough", () => {
  for (const [ci, reason] of [
    [undefined, "It has no CI"],
    ["pending", "CI is running"],
    ["unknown", "Ducky cannot tell if its CI passed"],
  ] as const)
    assert.equal(mergeRefusal({ ...ready, ci }, { number: 6 }), reason);
});

test("A stack comes before what GitHub says about the branch", () => {
  assert.equal(
    mergeRefusal({ ...ready, mergeState: "behind" }, { number: 6 }),
    "Merge #6 first",
  );
  for (const [mergeState, reason] of [
    ["approval", "Needs an approval"],
    ["blocked", "A rule of the repository blocks it"],
    ["behind", "Its branch is behind its base branch"],
    [
      "leftover",
      "Its base branch was already merged. Change the base branch on GitHub",
    ],
    ["queue", "Its base branch uses a merge queue. Merge it on GitHub"],
    ["unknown", "GitHub is still checking it"],
    [undefined, "GitHub is still checking it"],
  ] as const)
    assert.equal(mergeRefusal({ ...ready, mergeState }), reason);
});
