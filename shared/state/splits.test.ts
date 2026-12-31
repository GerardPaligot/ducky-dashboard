import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { splits, tasks } from "../demo/data/splits.ts";
import { type ShownSplit } from "../../shared/schema/splits.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { upNext } from "./next.ts";
import {
  asPlan,
  isFree,
  isPart,
  numberIn,
  partNames,
  queueOfSplits,
  splitNote,
} from "./splits.ts";
import { neighbourOf } from "../../shared/splits.ts";

const [toApprove, atWork] = splits;

const view = (...splits: ShownSplit[]): Snapshot => ({
  ...{ agents: [], errors: {}, prs: [], tasks, splits },
});

const inState = (
  split: ShownSplit,
  at: number,
  state: ShownSplit["parts"][number]["state"],
): ShownSplit => ({
  ...split,
  parts: split.parts.map((p, i) => (i === at ? { ...p, state } : p)),
});

test("The list says what a split needs, or how many sub tasks are done", () => {
  const noteOf = (split: ShownSplit) =>
    splitNote(split.taskId, view(split))?.text;
  assert.equal(noteOf(toApprove), "Split to approve");
  assert.equal(noteOf(atWork), "2 of 4 done");
  const held = inState(atWork, 2, { kind: "held", reason: "It stopped." });
  assert.equal(noteOf(held), "Needs you · 2 of 4 done");
  assert.equal(noteOf(inState(atWork, 3, { kind: "left" })), "2 of 3 done");
  const over = { kind: "over", at: atWork.createdAt, how: "done" } as const;
  assert.equal(noteOf({ ...atWork, state: over }), undefined);
});

test("A split needs the owner only for what nothing else says", () => {
  const reasons = (...all: ShownSplit[]) =>
    queueOfSplits(view(...all)).map((i) => i.reason);
  assert.deepEqual(reasons(toApprove, atWork), ["Split to approve"]);
  const held = { kind: "held", reason: "It stopped." } as const;
  assert.deepEqual(reasons(inState(atWork, 2, held)), ["Needs you"]);
  assert.deepEqual(reasons(inState(atWork, 2, { ...held, told: true })), []);
});

test("A sub task that is left out has no number and no neighbour", () => {
  const left = inState(atWork, 1, { kind: "left" });
  const [first, second, third] = left.parts;
  assert.equal(numberIn(left, second.key), 0);
  assert.equal(partNames(left)(third.key), "sub task 2");
  assert.equal(neighbourOf(left, first.key, 1)?.key, third.key);
  assert.equal(neighbourOf(left, first.key, -1), undefined);
  assert.equal(neighbourOf(left, second.key, 1), undefined);
});

test("The owner can change a sub task until its agent starts", () => {
  const [, , third, last] = atWork.parts;
  assert.equal(isFree(third, {}), false);
  assert.equal(isFree(last, {}), true);
  const assignments = [
    {
      ...{ requestId: last.launchId, projectId: atWork.projectId },
      ...{ status: "started" as const, profile: "auto" as const },
      ...{ orchestrator: "paseo", provider: "claude" },
      createdAt: atWork.createdAt,
    },
  ];
  assert.equal(isFree(last, { assignments }), false);
});

test("Only a sub task that Ducky holds is a part, and nobody starts it next", () => {
  const parts = tasks.filter(isPart);
  assert.equal(parts.length, 3);
  const free = { ...parts[0], completed: false };
  const whole = { ...tasks[0], openSubtasks: 0 };
  assert.equal(
    isPart({ id: "example/app#2", parentId: "example/app#1" }),
    false,
  );
  const next = upNext({ ...view(), tasks: [free, whole] }, new Set());
  assert.ok(!JSON.stringify(next).includes(free.title));
  assert.ok(JSON.stringify(next).includes(whole.title));
});

test("A split has the states of a plan", () => {
  assert.equal(asPlan(toApprove).state.kind, "proposed");
  assert.equal(asPlan(atWork).state.kind, "running");
  const at = atWork.createdAt;
  const stopped = { ...atWork, state: { kind: "over", at, how: "stopped" } };
  assert.equal(asPlan(stopped as ShownSplit).state.kind, "stopped");
});
