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
});

test("On a task, an Implementer first writes the code", () => {
  const uses = usesHere("implementer", "task");
  assert.deepEqual(uses, ["auto", "investigator"]);
  assert.equal(mostUseful(uses), "auto");
  assert.deepEqual(withoutDesign(usesHere("architect", "task")), []);
});

test("A pull request from a fork offers nothing that changes or runs its code", () => {
  const fork = pull({ isCrossRepository: true });
  assert.deepEqual(usesHere("implementer", "pull", fork), []);
  assert.deepEqual(usesHere("optimizer", "pull", fork), ["perf-reviewer"]);
  assert.deepEqual(usesHere("documenter", "pull", fork), ["docs-reviewer"]);
  assert.deepEqual(usesHere("tester", "pull", fork), []);
  assert.deepEqual(usesHere("simplifier", "pull", fork), []);
  assert.deepEqual(usesHere("reviewer", "pull", fork), ["reviewer"]);
});
