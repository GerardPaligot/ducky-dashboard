import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Bot } from "../shared/schema/bots.ts";
import { type Run, type Workflow } from "../shared/schema/workflows.ts";
import { type AnswerRules, waitsForOwner } from "./blocks.ts";

const run = { id: "launch", taskId: "example/app#1" } as Run;
const sourceId = "/app";
const rules: AnswerRules = {
  ...{ by: "later", sourceId, roadmaps: [] },
  bots: [{ id: "chief", kind: "chief", sourceId }] as Bot[],
  workflows: [{ sourceId, on: true }] as Workflow[],
};

for (const [name, change, waits] of [
  ["the Chief of Staff answers after the owner", {}, true],
  ["the owner answers", { by: "you" }, false],
  ["the Chief of Staff answers at once", { by: "lead" }, false],
  [
    "the workflow is off",
    { workflows: [{ sourceId, on: false }] as Workflow[] },
    false,
  ],
  ["the Chief of Staff is gone", { bots: [] }, false],
] satisfies [string, Partial<AnswerRules>, boolean][])
  test(`The time of the owner ${waits ? "has an end" : "has no end"} when ${name}`, () => {
    assert.equal(waitsForOwner(run, { ...rules, ...change }), waits);
  });

test("After a restore, nobody answers before the owner looked", () => {
  assert.equal(waitsForOwner({ ...run, restored: true }, rules), false);
});
