import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type PR } from "../../shared/schema/pulls.ts";
import { mostUseful, usesHere, withoutDesign } from "./uses.ts";

const pull = (more: Partial<PR> = {}): PR => ({
  ...{ number: 7, title: "Change", branch: "work", baseRefName: "main" },
  ...{ url: "https://github.com/example/app/pull/7", review: "unknown" },
  ...{ headRefOid: "a".repeat(40), isCrossRepository: false, ...more },
});

const first = (kind: Parameters<typeof usesHere>[0], pr: PR) =>
  mostUseful(usesHere(kind, "pull", pr), pr);

test("On a pull request, an Implementer first gets conflicts, then a failed CI, then comments", () => {
  const broken = { conflicts: true, ci: "failed", unresolved: 2 } as const;
  assert.equal(first("implementer", pull(broken)), "conflict-fixer");
  assert.equal(
    first("implementer", pull({ ...broken, conflicts: false })),
    "ci-fixer",
  );
  assert.equal(first("implementer", pull({ unresolved: 2 })), "review-fixer");
});

test("On a pull request, the other kinds first get their review", () => {
  assert.equal(first("optimizer", pull()), "perf-reviewer");
  assert.equal(first("documenter", pull()), "docs-reviewer");
  assert.equal(first("architect", pull()), "architecture-reviewer");
  assert.equal(first("guardian", pull()), "security-reviewer");
});

test("On a task, an Implementer first writes the code", () => {
  const uses = usesHere("implementer", "task");
  assert.deepEqual(uses, ["auto", "investigator"]);
  assert.equal(mostUseful(uses), "auto");
  assert.deepEqual(withoutDesign(usesHere("architect", "task")), []);
});

test("On a task, a Guardian first fixes a security problem, and can look for others", () => {
  const uses = usesHere("guardian", "task");
  assert.deepEqual(uses, ["security-fixer", "security-finder"]);
  assert.equal(mostUseful(uses), "security-fixer");
});

test("A pull request from a fork offers nothing that changes or runs its code", () => {
  const fork = pull({ isCrossRepository: true });
  assert.deepEqual(usesHere("implementer", "pull", fork), []);
  assert.deepEqual(usesHere("optimizer", "pull", fork), ["perf-reviewer"]);
  assert.deepEqual(usesHere("documenter", "pull", fork), ["docs-reviewer"]);
  // It only reads there.
  assert.deepEqual(usesHere("guardian", "pull", fork), ["security-reviewer"]);
  assert.deepEqual(usesHere("tester", "pull", fork), []);
  // Its first use stays the one that the form selects.
  const testing = usesHere("tester", "pull", pull());
  assert.deepEqual(testing, ["tester", "test-checker"]);
  assert.equal(mostUseful(testing, pull()), "tester");
  assert.deepEqual(usesHere("designer", "pull", fork), []);
  assert.deepEqual(usesHere("designer", "pull", pull()), [
    "interface-reviewer",
  ]);
  assert.deepEqual(usesHere("simplifier", "pull", fork), []);
  assert.deepEqual(usesHere("reviewer", "pull", fork), ["reviewer"]);
});

test("A Challenger evaluates an idea only in a project", () => {
  assert.deepEqual(usesHere("challenger", "task"), [
    "challenger",
    "idea-evaluator",
  ]);
  assert.deepEqual(usesHere("challenger", "outside"), ["challenger"]);
  assert.deepEqual(usesHere("challenger", "pull", pull()), ["challenger"]);
});
