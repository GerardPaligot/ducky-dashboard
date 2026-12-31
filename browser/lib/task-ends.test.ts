import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ShownTaskEnd } from "../../shared/schema/task-ends.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { unknownBlocks } from "../../shared/tasks.ts";
import { busyTasks, label, taskEntry, taskNote, taskState } from "./work.ts";

const quiet: Snapshot = { agents: [], prs: [], tasks: [], errors: {} };
const id = `mylist:${crypto.randomUUID()}:a1`;
const own: Task = { id, title: "Task", url: "" };
const none = { tasks: [], unchecked: 0 };
const known = { ...own, relations: { blockedBy: none, blocking: none } };

test("A task whose list does not say what blocks it is not ready, and the page says so", () => {
  assert.equal(taskState(own, quiet, new Set()), undefined);
  assert.equal(
    unknownBlocks(own),
    "Ducky does not know what blocks this task.",
  );
  assert.deepEqual(taskState(known, quiet, new Set()), { kind: "ready" });
  assert.equal(unknownBlocks(known), undefined);
  assert.equal(unknownBlocks({ ...own, completed: true }), undefined);
  // Another service only could not be read.
  assert.equal(unknownBlocks({ ...own, id: "42" }), undefined);
  // The ID of its own list, without the one of the list.
  assert.equal(label(taskEntry(own), quiet), "a1");
});

test("A task whose work is over is not ready while its list still has it open", () => {
  const end: ShownTaskEnd = {
    ...{ id: crypto.randomUUID(), projectId: crypto.randomUUID() },
    ...{ taskId: id, title: "Task", createdAt: "", tries: 0 },
    state: { kind: "wanted" },
  };
  const over = { ...quiet, taskEnds: [end] };
  assert.equal(taskState(known, over, busyTasks(over)), undefined);
  assert.equal(
    taskNote(known, over, busyTasks(over))?.text,
    "Marked as done soon",
  );
});
