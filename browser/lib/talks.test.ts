import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { withServices } from "../../shared/services.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { workToTalkAbout } from "./talks.ts";

const sourceId = "/projects/one";
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const at = (minute: number) => `2026-03-10T10:0${minute}:00.000Z`;
const task = { id: "42", title: "Task", url: "" };
const chief: Bot = {
  ...{ id: uuid(9), sourceId, name: "Boss", picture: "duck", kind: "chief" },
  ...{ instructions: "", comments: false },
  settings: { orchestrator: "paseo", account: "one", provider: "codex" },
};
const launch = (n: number, more: Partial<Assignment> = {}): Assignment => ({
  ...{ requestId: uuid(n), projectId: "one", taskId: task.id, profile: "auto" },
  ...{ orchestrator: "paseo", provider: "codex", status: "started" },
  createdAt: at(n),
  ...more,
});
const run = (more: Partial<ShownRun> = {}): ShownRun => ({
  ...{ id: uuid(1), projectId: "one", taskId: task.id, title: "Task" },
  ...{ createdAt: at(1), steps: [], state: { kind: "waiting", step: "code" } },
  ...more,
});
const data = (more: Partial<Snapshot> = {}): Snapshot => ({
  ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
  bots: [chief],
  projects: [
    withServices({
      ...{ id: "one", name: "One", repository: "example/one", sourceId },
      ...{ workspaceId: "main", workspaceName: "Main" },
      tasks: { tracker: "github" },
    }),
  ],
  ...more,
});
const of = (more: Partial<Snapshot>, completed = false) =>
  workToTalkAbout(
    {
      task: { ...task, completed },
      taskId: task.id,
      run: more.workflows?.runs[0],
    },
    data(more),
  )?.id;

test("the owner can talk about the last agent that writes the code of a task", () => {
  const assignments = [
    launch(1),
    launch(2),
    launch(3, { profile: "reviewer" }),
    launch(4, { existingAgentId: "one" }),
    launch(5, { status: "failed" }),
    launch(6, { taskId: "7" }),
  ];
  assert.equal(of({ assignments }), uuid(2));
  assert.equal(of({ assignments: assignments.slice(2) }), undefined);
});

test("a workflow is the work, whatever started since", () => {
  const assignments = [launch(1), launch(2, { profile: "ci-fixer" })];
  const workflows = { saved: [], runs: [run()] };
  assert.equal(of({ assignments, workflows }), uuid(1));
});

test("nobody can talk about work that is over, or without a Chief of Staff", () => {
  const assignments = [launch(1)];
  const over = { saved: [], runs: [run({ dismissed: true })] };
  assert.equal(of({ assignments, workflows: over }), undefined);
  assert.equal(of({ assignments }, true), undefined);
  assert.equal(of({ assignments, bots: [] }), undefined);
});

test("only its workflow says that a task in no list goes on", () => {
  const assignments = [launch(1)];
  const about = (run?: ShownRun) =>
    workToTalkAbout({ run, taskId: task.id }, data({ assignments }))?.id;
  assert.equal(about(run()), uuid(1));
  assert.equal(about(), undefined);
});
