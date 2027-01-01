import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Early } from "../shared/schema/early.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { endOf, withCommand, type Update } from "./early-updates.ts";
import { followLocal } from "./local.ts";
import { stop, wait } from "./turns.ts";
import { type Facts, type Pull, type Turn } from "./workflows-types.ts";

// The commit that the task started from, the merged code, and the branch of the task.
const [start, main, head] = ["a", "b", "c"].map((name) => name.repeat(40));
const early: Early = { start, depth: 1, from: [] };
const below = { kind: "merged" as const, commits: [main], main };
const next: Update["next"] = { onto: main, way: "replay", conflicts: [] };
const command = `\`git rebase --no-autosquash --no-update-refs --onto ${main} ${start}\``;
const rested: Turn = { kind: "done", rested: true };

// What a reviewed task does once the code that it started from is merged.
const decide = (update: Partial<Update>, steps: Partial<Run["next"]> = {}) =>
  followLocal(
    {
      ...{ early, local: { commit: head }, next: steps },
      state: { kind: "waiting", step: "update" },
    } as unknown as Run,
    {
      reviews: [],
      turns: {
        ...{ code: rested, fix: { kind: "none" }, open: { kind: "none" } },
        update: update.lastBy ? rested : { kind: "none" },
      },
      local: {
        findings: [],
        tree: { head, changes: [] },
        early: {
          below,
          update: { head, isDone: false, hadConflict: [], next, ...update },
        },
      },
    } as unknown as Facts,
  );
const sends = (by: "author" | "fixer", next: Update["next"]) => ({
  ...{ kind: "local", step: "update", commit: head, next, by },
});
const updated = (conflicts: string[] = []) => ({
  kind: "updated",
  end: { onto: main, commit: head, way: "replay", conflicts },
});

test("The author gets the merged code, once", () => {
  assert.deepEqual(decide({}), sends("author", next));
  const notThere = stop(
    "update",
    "The branch of this task does not have the merged code yet. Read the answer of its agent, then choose Resume.",
  );
  assert.deepEqual(decide({ lastBy: "author" }), notThere);
  assert.deepEqual(
    decide({ isDone: true, reached: main, lastBy: "author" }),
    updated(),
  );
});

test("A branch that the owner updated by hand needs no message", () => {
  assert.deepEqual(decide({ isDone: true, reached: main }), updated());
});

test("A conflict goes to who can solve it, or to the owner with the files and the command", () => {
  const conflict = { next: { ...next, conflicts: ["both.ts"] } };
  assert.deepEqual(
    decide(conflict),
    stop(
      "update",
      `The merged code conflicts with this work in both.ts, and nobody fixes conflicts in this project. Run ${command} in its worktree and solve them, then choose Resume.`,
    ),
  );
  const conflicts = {} as NonNullable<Run["next"]["conflicts"]>;
  assert.deepEqual(
    decide(conflict, { conflicts }),
    sends("author", conflict.next),
  );
  const update = { fixer: {} } as NonNullable<Run["next"]["update"]>;
  assert.deepEqual(
    decide(conflict, { conflicts, update }),
    sends("fixer", conflict.next),
  );
  // The author reads what the bot did.
  assert.deepEqual(
    decide(
      { ...conflict, isDone: true, lastBy: "fixer" },
      { conflicts, update },
    ),
    sends("author", conflict.next),
  );
});

test("When a message cannot start, the owner gets the command to run", () => {
  assert.deepEqual(
    withCommand(stop("update", "Its agent is gone."), early, next),
    stop(
      "update",
      `Its agent is gone. You can also run ${command} in its worktree, then choose Resume.`,
    ),
  );
  const waiting = wait("update", "It waits for a place.");
  assert.deepEqual(withCommand(waiting, early, next), waiting);
});

test("The files that had a conflict stay known, also when the owner opens the pull request", () => {
  const known = { ...early, conflicts: ["both.ts"] };
  const pull = { head } as Pull;
  assert.deepEqual(endOf(known, below, undefined, pull), {
    ...{ onto: main, commit: head, way: "pull", conflicts: ["both.ts"] },
  });
  const update = { head, isDone: true, reached: main, next };
  assert.deepEqual(
    endOf(known, below, { ...update, hadConflict: ["both.ts"] }, undefined),
    updated(["both.ts"]).end,
  );
});
