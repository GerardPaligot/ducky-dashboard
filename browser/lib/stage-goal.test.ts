import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { read } from "../demo/state.ts";
import { goalEvents, historyLine } from "./stage-line-history.ts";
import { subjectOf } from "./stage-subject.ts";
import { queue } from "./work.ts";

const taskId = "example/plants#83";

const subject = (more: Partial<Snapshot> = {}, about: Partial<Task> = {}) => {
  const data = { ...read(), ...more };
  const task = { ...data.tasks.find((t) => t.id === taskId)!, ...about };
  return subjectOf(
    { task },
    { ...{ view: data, overview: data, busy: new Set(), pulls: data.prs } },
  );
};

test("One task of the demo has a goal, and it asks nothing of the owner", () => {
  const { goals } = read();
  assert.deepEqual(
    goals?.map((g) => g.taskId),
    [taskId],
  );
  assert.equal(subject().goal?.goals.length, 1);
  const count = (data: Snapshot) => queue(data).length;
  assert.equal(count(read()), count({ ...read(), goals: [] }));
});

test("A task whose bot said nothing shows nothing", () => {
  const { goal, goals } = subject({ goals: undefined });
  assert.deepEqual([goal, goals], [undefined, []]);
});

test("After the end of its task, the goal is only in the history", () => {
  const ended = subject({ agents: [], prs: [] }, { completed: true });
  assert.equal(ended.goal, undefined);
  assert.deepEqual(
    goalEvents(ended).map((e) => e.label),
    ["The bot said its goal"],
  );
  // It is enough for the line, also when no agent is left.
  assert.match(historyLine(ended)!.result, /^Last change/);
});

test("Without a workflow, a goal can only be corrected while its bot works", () => {
  const { agents, workflows } = read();
  const off = { workflows: { ...workflows!, runs: [] } };
  assert.equal(subject(off).goal!.open, true);
  const done = agents.map((a) =>
    a.taskId === taskId ? { ...a, status: "done" as const } : a,
  );
  assert.equal(subject({ ...off, agents: done }).goal!.open, false);
});
