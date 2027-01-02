import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type StartFacts } from "../../shared/start-defaults.ts";
import { teamLines, textLine, warningsOf } from "./start-shown.ts";

type Team = Parameters<typeof teamLines>[0];

const bee = { id: "bee", name: "Bee" };
const moth = { id: "moth", name: "Moth" };
const team = {
  ...{ on: true, wanted: [bee], always: [], withoutDesign: [bee, moth] },
  conditional: [{ bot: bee, byLead: false, rule: { lines: 50 } }],
} as unknown as Team;

const overview = { agents: [], tasks: [], prs: [] } as unknown as Snapshot;

test("The owner reads the sentences of the page before a start", () => {
  assert.ok(
    teamLines(team, overview, "Cook", {}).includes(
      "Bee reviews only when at least 50 lines changed.",
    ),
  );
  const warnings = (open: number, unchecked: number) =>
    warningsOf(
      {
        ...{ overview, view: overview },
        task: {
          ...{ id: "example/app#1", title: "One", url: "" },
          relations: {
            blockedBy: {
              tasks: Array.from({ length: open }, () => ({
                ...{ id: "example/app#2", title: "Two", completed: false },
              })),
              unchecked,
            },
          },
        },
      } as unknown as StartFacts,
      { evaluated: false, profile: "auto", shared: false, team },
    );
  const leftOut = "Bee and Moth are left out, because this task has no design.";
  assert.deepEqual(warnings(1, 2), [
    "Blocked by example/app#2 Two. Ducky could not check 2 tasks.",
    leftOut,
  ]);
  assert.deepEqual(warnings(0, 1), [
    "This task may be blocked. Ducky could not check 1 task.",
    leftOut,
  ]);
  assert.deepEqual(warnings(0, 0), [leftOut]);
});

test("A long text of a task is cut in the preview, and an empty one has no line", () => {
  const line = (body: string) => textLine({ body, taskId: "example/app#1" });
  assert.deepEqual(line(" "), []);
  const cut = String(line("a".repeat(400)));
  assert.ok(cut.endsWith("a… --prompts prints all of it."));
  assert.ok(cut.length < 360);
});
