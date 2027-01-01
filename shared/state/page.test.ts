import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type History } from "../schema/history.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { withHistory, withReads } from "./page.ts";
import { type LinkedProject } from "../schema/projects.ts";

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

test("The page of a project says when it read its tasks and its code, and keeps a pause", () => {
  const use = (role: "tasks" | "code", more = {}) => ({
    ...{ id: "github" as const, role },
    ...more,
  });
  const project = {
    id: "p",
    uses: [use("tasks"), use("code", { pausedAt: "2026-01-01" })],
  } as LinkedProject;
  const read = {
    id: "p",
    uses: [
      use("tasks", { readAt: "2026-01-02", problem: "No answer." }),
      use("code", { readAt: "2026-01-02" }),
    ],
  } as LinkedProject;
  const [tasks, code] = withReads(project, read)!.uses!;
  assert.equal(tasks.readAt, "2026-01-02");
  assert.equal(tasks.problem, "No answer.");
  assert.equal(code.readAt, undefined);
  // The agents are the ones of the overview, and each role has its own read.
  const agents = { id: "paseo", role: "agents" } as never;
  const both = { ...project, uses: [agents, use("code")] } as LinkedProject;
  const [kept, own] = withReads(both, {
    ...read,
    uses: [
      { id: "paseo", role: "agents", problem: "No." } as never,
      ...read.uses!,
    ],
  })!.uses!;
  assert.equal(kept, agents);
  assert.equal(own.problem, undefined);
  assert.equal(withReads(project, { ...read, id: "other" }), project);
});
