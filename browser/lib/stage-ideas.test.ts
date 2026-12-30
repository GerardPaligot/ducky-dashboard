import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type CompletionEvent } from "../../shared/schema/completions.ts";
import { type Decision } from "../../shared/schema/ideas.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { ideaJob } from "../../shared/evaluations.ts";
import { completions, agents, assignments } from "../demo/data/completions.ts";
import { project, roadmaps, tasks } from "../demo/data/roadmaps.ts";
import { subjectOf } from "./stage-subject.ts";
import { stageOf } from "./stage.ts";
import { actionOfStep } from "./step-row.ts";
import { busyTasks, queue, taskNote } from "./work.ts";

// What the page says about an idea that a bot evaluated.

const at = "2026-01-02T12:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const task = tasks[0];

const evaluated = (decision: Decision): CompletionEvent => ({
  ...{ kind: "evaluated", at, decision, reason: "The reason." },
  principles: { state: "none", note: "No file." },
  goal: { state: "none", note: "No file." },
  test: { state: "none", note: "Too small." },
  ...{ proofs: [{ how: "read", what: "The code." }], details: "The rest." },
});
const left: CompletionEvent = { kind: "left", at };

const view = (events: CompletionEvent[]): Snapshot => ({
  ...{ agents: [], errors: {}, prs: [], projects: [project] },
  tasks: [{ ...task, completed: false }],
  assignments: [
    {
      ...{ requestId: id, projectId: project.id, taskId: task.id },
      ...{ profile: ideaJob, orchestrator: "paseo", provider: "claude" },
      ...{ workspaceId: "w", status: "started", createdAt: at },
    },
  ],
  completions: [
    {
      ...{ id, projectId: project.id, taskId: task.id, title: task.title },
      ...{ createdAt: at, events },
    },
  ],
});

function shown(events: CompletionEvent[]) {
  const data = view(events);
  const from = { view: data, overview: data, project, pulls: [] };
  const busy = busyTasks(data);
  return stageOf(subjectOf({ task: data.tasks[0] }, { ...from, busy }));
}

const path = (events: CompletionEvent[]) =>
  shown(events)
    .path?.map((p) => `${p.id} ${p.state}`)
    .join(", ");

test("the decision about an idea is the state of its task, until the owner chooses", () => {
  for (const [decision, label] of [
    ["do", "Do it"],
    ["smaller", "Do a smaller version"],
    ["dont", "Don't"],
    ["later", "Not yet"],
  ] as const) {
    const data = view([evaluated(decision)]);
    const { now, words } = shown([evaluated(decision)]);
    assert.deepEqual(
      [now.kind, words.label, words.text],
      ["result", label, "The reason."],
    );
    assert.equal(taskNote(data.tasks[0], data, busyTasks(data))?.text, label);
    assert.deepEqual(
      queue(data).map((q) => q.reason),
      [label],
    );
    // The label stays, and the task needs nobody.
    const open = view([evaluated(decision), left]);
    assert.equal(taskNote(open.tasks[0], open, busyTasks(open))?.text, label);
    assert.deepEqual(queue(open), []);
  }
});

test("the path of an idea has no final check", () => {
  const answer = evaluated("do");
  assert.equal(path([answer]), "evaluation you, completed later");
  assert.equal(path([answer, left]), "evaluation done, completed later");
  assert.equal(
    path([answer, { kind: "approved", at, comment: "" }]),
    "evaluation done, completed now",
  );
  // Its agent ended without a decision.
  assert.equal(
    path([{ kind: "silent", at, reason: "It ended." }]),
    "evaluation you, completed later",
  );
});

test("the path of an idea is the same while its bot works", () => {
  const evaluator = assignments.find((a) => a.profile === ideaJob)!;
  const agent = agents.find((a) => a.id === evaluator.agentId)!;
  const data: Snapshot = {
    ...view([]),
    tasks: [{ ...task, id: evaluator.taskId!, completed: false }],
    agents: [{ ...agent, status: "running", progress: { kind: "working" } }],
    assignments: [evaluator],
    completions: [],
  };
  const from = { view: data, overview: data, project, pulls: [] };
  const pathWith = (overview: Snapshot) =>
    stageOf(
      subjectOf(
        { task: data.tasks[0] },
        { ...from, overview, busy: busyTasks(data) },
      ),
    ).path?.map((p) => p.id);
  assert.deepEqual(pathWith(data), ["evaluation", "completed"]);
  // Another bot that also works on it writes the code.
  const other = { ...evaluator, profile: "auto" as const };
  assert.equal(
    pathWith({ ...data, assignments: [evaluator, other] })?.[0],
    "code",
  );
});

test("the decisions count the evaluations", () => {
  const said = (events: CompletionEvent[]) =>
    shown(events).lines.find((l) => l.id === "decisions")?.result;
  assert.equal(said([evaluated("later")]), "1 evaluation");
  assert.equal(said([evaluated("later"), left]), "1 evaluation");
  assert.equal(
    said([{ kind: "silent", at, reason: "It ended." }]),
    "No result",
  );
});

test("a step that an evaluation holds leads to the answer, and not to a new start", () => {
  const plan = roadmaps.find((r) => r.projectId === project.id)!;
  const step = {
    ...{ ...plan.steps[0], taskId: task.id, launchId: id },
    state: { kind: "held", reason: "Don't: The reason.", told: true },
  } as const;
  for (const events of [[evaluated("dont")], [evaluated("dont"), left]])
    assert.deepEqual(actionOfStep(step, plan, view(events), []), {
      kind: "answer",
    });
});

test("the evaluated idea of the demo has everything that its card shows", () => {
  const known = completions.flatMap((c) =>
    c.events.filter((e) => e.kind === "evaluated"),
  );
  assert.equal(known.length, 1);
  assert.deepEqual(new Set(known[0].proofs.map((p) => p.how)).size, 3);
});
