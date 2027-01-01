import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Stack } from "../shared/schema/early.ts";
import { type Run } from "../shared/schema/workflows.ts";
import {
  blocksIn,
  followStack,
  removesApproval,
  type StackFacts,
} from "./early-stacks.ts";
import { type Pull } from "./workflows-types.ts";

// The commits of the branch below: where the task started, and its latest one.
const [start, latest] = ["a".repeat(40), "b".repeat(40)];
const head = "c".repeat(40);
const url = "https://github.com/example/app/pull/";

// What Ducky does with #72, whose branch is on the one of #71.
function decide(
  found: Partial<StackFacts>,
  pull: Partial<Pull> = {},
  stack: Partial<Stack> = {},
) {
  const saved = { number: 71, url: url + 71, branch: "below" };
  const run = {
    early: {
      ...{ start, depth: 1, from: [] },
      stack: { ...saved, head, link: { tries: 1, done: true }, ...stack },
    },
  } as unknown as Run;
  return followStack(
    run,
    { now: 0, turns: {} } as Parameters<typeof followStack>[1],
    {
      ...{ kind: "open", launch: "one" },
      pull: { ...saved, state: "OPEN", head: latest },
    },
    { number: 72, url: url + 72, state: "OPEN", into: "below", ...pull },
    {
      ...{ here: head, there: head, base: latest, main: "main" },
      ...{ hasStart: true, hasThere: true, hasMerges: false, keeps: true },
      ...{ merges: false, lowerFits: true, blocks: [], ...found },
    },
  );
}

const waits = (note: string) => ({
  ...{ kind: "waiting", step: "update", note },
});
const replay = (onto: string) => ({
  ...{ kind: "stack", do: "replay", onto, commit: head },
});

for (const [name, rules, removes] of [
  ["removes approvals", { dismisses: true }, true],
  ["keeps approvals", { dismisses: false }, false],
  ["does not say it", {}, true],
  ["cannot be read", undefined, true],
] as const)
  test(`An approval below new commits, when the rule ${name}`, () => {
    const dismisses = removesApproval(rules);
    assert.equal(dismisses, removes);
    const held =
      "It is behind #71. An update now would remove its approval, so Ducky waits for the merge of #71. A new approval will probably be needed after it.";
    assert.deepEqual(
      decide({ dismisses }, { approved: true }),
      removes ? waits(held) : replay(latest),
    );
    // Without the approval, nothing holds it back.
    assert.deepEqual(decide({ dismisses }), replay(latest));
  });

const quiet = { pull: { mine: true }, works: false, isAhead: false };
const tree = { branch: "below", changes: 0 };
for (const [name, side, why] of [
  [
    "another author",
    { ...quiet, pull: { mine: false } },
    "#71 is not your pull request.",
  ],
  ["an agent at work", { ...quiet, works: true }, "An agent works on #71."],
  [
    "changes that nobody committed",
    { ...quiet, branch: "below", tree: { ...tree, changes: 1 } },
    "The worktree of #71 has uncommitted changes.",
  ],
  [
    "another branch in its worktree",
    { ...quiet, branch: "below", tree: { ...tree, branch: "aside" } },
    "The worktree of #71 is on another branch.",
  ],
  [
    "commits that nobody pushed",
    { ...quiet, isAhead: true },
    "#71 has commits that are only on this Mac.",
  ],
] as const)
  test(`An update, or the solution of a conflict, waits with ${name}`, () => {
    const blocks = blocksIn("#71", side);
    assert.deepEqual(blocks, [why]);
    const note = "Ducky updates it later: " + why;
    assert.deepEqual(decide({ blocks }), waits(note));
    // The solution is on the latest code below already.
    const solved = { base: start, blocks };
    assert.deepEqual(decide(solved, {}, { unsent: true }), waits(note));
  });

test("Without anything in the way, the update and the solution go out", () => {
  const blocks = blocksIn("#71", { ...quiet, branch: "below", tree });
  assert.deepEqual(blocks, []);
  // Nobody knows the branch, or the pull request did not open yet.
  assert.deepEqual(blocksIn("#71", { ...quiet, tree }), []);
  assert.deepEqual(blocksIn("This task", { ...quiet, pull: undefined }), []);
  assert.deepEqual(decide({ blocks }), replay(latest));
  assert.deepEqual(
    decide({ base: start, blocks }, {}, { unsent: true }),
    replay(start),
  );
});
