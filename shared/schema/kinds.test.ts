import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  botUse,
  canReview,
  hasUse,
  kinds,
  kindFor,
  startsOnPull,
  usesAt,
  usesOf,
  type KindId,
} from "./kinds.ts";
import { canPost, profileOf, profiles, type ProfileId } from "./profiles.ts";

type Uses = Partial<Record<"task" | "pull" | "own", ProfileId[]>>;

// What the guide says about each kind.
const table: Record<KindId, Uses> = {
  implementer: {
    task: ["auto", "investigator"],
    pull: ["conflict-fixer", "ci-fixer", "review-fixer"],
    own: ["findings-fixer", "final-fixer", "block-fixer"],
  },
  architect: {
    task: ["architect"],
    pull: ["architecture-reviewer"],
    own: ["task-splitter"],
  },
  optimizer: {
    task: ["perf-improver"],
    pull: ["perf-reviewer", "perf-improver"],
  },
  simplifier: { task: ["code-simplifier"], pull: ["simplifier"] },
  reviewer: { pull: ["reviewer"] },
  tester: { pull: ["tester", "test-checker"] },
  designer: { pull: ["interface-reviewer"] },
  documenter: {
    task: ["docs-writer"],
    pull: ["docs-reviewer", "docs-updater"],
  },
  guardian: {
    task: ["security-fixer", "security-finder"],
    pull: ["security-reviewer"],
  },
  gardener: { own: ["cleanup-finder"] },
  challenger: { task: ["challenger", "idea-evaluator"], pull: ["challenger"] },
  assistant: {
    own: [
      "project-chat",
      "lesson-finder",
      "compass-finder",
      "compass-writer",
      "compass-tester",
      "commit-reviewer",
      "finding-matcher",
      "task-researcher",
    ],
  },
  chief: {
    own: [
      ...(["project-lead", "task-lead", "final-checker"] as const),
      ...(["block-checker", "design-checker", "result-checker"] as const),
      "start-chooser",
    ],
  },
  "own-job": { own: ["own-reader", "own-writer"] },
};

for (const { id, name, task, pull, own } of kinds)
  test(`${name} has its uses, and no other`, () => {
    const { task: onTask = [], pull: onPull = [], own: apart = [] } = table[id];
    assert.deepEqual([task, pull, own], [onTask, onPull, apart]);
    const uses = [...onTask, ...onPull, ...apart];
    for (const profile of profiles)
      assert.equal(hasUse(id, profile.id), uses.includes(profile.id));
  });

// What the guide says too.
const firstNames: Record<KindId, string> = {
  implementer: "Executor",
  architect: "Formalizer",
  optimizer: "Perf Demon",
  simplifier: "Deleter",
  reviewer: "Bug Hunter",
  tester: "Breaker",
  designer: "Pixel Peeper",
  documenter: "Scribe",
  guardian: "Red Teamer",
  gardener: "Gardener",
  challenger: "Gatekeeper",
  assistant: "Researcher",
  chief: "Chief of Staff",
  "own-job": "Specialist",
};

test("Each kind has its own first name, which is the name of no other kind", () => {
  for (const { id, firstName } of kinds) {
    assert.equal(firstName, firstNames[id]);
    assert.ok(firstName.length >= 1 && firstName.length <= 60);
    for (const other of kinds)
      if (other.id !== id)
        assert.ok(![other.name, other.firstName].includes(firstName), id);
  }
});

test("A use without a pull request is the only one that a task offers", () => {
  for (const { id } of kinds)
    for (const use of usesAt(id, "task"))
      assert.equal(profileOf(use).requiresPR, false, use);
});

test("A review can never edit or push, whatever its kind can do besides", () => {
  for (const { id, edits, pushes } of profiles)
    if (canPost(id)) assert.deepEqual([edits, pushes], [false, false], id);
  // The same bot can do both, so the rights cannot come from its kind.
  assert.ok(canReview("optimizer") && profileOf("perf-improver").edits);
  assert.ok(canReview("documenter") && profileOf("docs-updater").pushes);
  assert.ok(canReview("guardian") && profileOf("security-fixer").edits);
});

test("Every use has one kind, except the one that no bot has any more", () => {
  for (const { id } of profiles) {
    const with_ = kinds.filter((k) => hasUse(k.id, id));
    assert.equal(with_.length, id === "custom" ? 0 : 1, id);
    if (with_.length) assert.equal(kindFor(id), with_[0].id);
  }
});

test("Only what a kind does on a pull request starts there without a task", () => {
  assert.ok(startsOnPull("docs-updater") && startsOnPull("ci-fixer"));
  assert.ok(!startsOnPull("auto") && !startsOnPull("docs-writer"));
  assert.ok(startsOnPull("security-reviewer"));
  assert.ok(
    !startsOnPull("security-fixer") && !startsOnPull("security-finder"),
  );
  assert.ok(!startsOnPull("final-checker") && !startsOnPull("findings-fixer"));
});

test("Only the Guardian that fixes can change code, and none of its uses pushes", () => {
  const rights = usesOf("guardian").map((use) => {
    const { edits, pushes, requiresPR, review } = profileOf(use);
    return [use, requiresPR, edits, pushes, review];
  });
  assert.deepEqual(rights, [
    ["security-fixer", false, true, false, false],
    ["security-finder", false, false, false, false],
    ["security-reviewer", true, false, false, "posts"],
  ]);
});

test("A page names the bot and what it does", () => {
  assert.equal(
    botUse({ name: "Optimizer" }, "perf-reviewer"),
    "Optimizer · Review performance",
  );
  assert.equal(botUse(undefined, "conflict-fixer"), "Fix conflicts");
});
