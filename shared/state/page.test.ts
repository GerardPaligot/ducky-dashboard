import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type History } from "../schema/history.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { withHistory } from "./page.ts";

const run = (id: string, more: Partial<ShownRun> = {}) =>
  ({ id, title: "Short", reports: undefined, ...more }) as ShownRun;

test("The history gives back what left the overview", () => {
  const overview = {
    ...{ agents: [], prs: [], tasks: [], errors: {} },
    workflows: {
      saved: [],
      runs: [run("over", { dismissed: true }), run("open")],
    },
    assignments: [{ requestId: "kept", instructions: undefined }],
  } as unknown as Snapshot;
  const found = {
    runs: [
      run("over", { dismissed: true, title: "Whole" }),
      run("open", { title: "Older", reports: [] }),
      run("gone"),
    ],
    designs: [{ id: "design" }],
    assignments: [{ requestId: "kept", instructions: "Do" }],
  } as unknown as History;
  const whole = withHistory(overview, found);
  assert.deepEqual(
    whole.workflows!.runs.map((r) => [r.id, r.title, !!r.reports]),
    // An open one only gets its reports.
    [
      ["over", "Whole", false],
      ["open", "Short", true],
      ["gone", "Short", false],
    ],
  );
  assert.deepEqual(whole.designs, found.designs);
  assert.deepEqual(whole.assignments, found.assignments);
  assert.equal(withHistory(overview), overview);
});
