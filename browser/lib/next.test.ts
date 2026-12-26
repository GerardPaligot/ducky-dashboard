import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { upNext } from "./next.ts";

// Its clocks change in the night of 29 March 2026.
process.env.TZ = "Europe/Paris";
const now = new Date(2026, 2, 10, 15);

const relation = (open: number, completed = 0, unchecked = 0) => ({
  tasks: Array.from({ length: open + completed }, (_, i) => ({
    id: String(900 + i),
    title: "Related",
    url: "",
    completed: i >= open,
  })),
  unchecked,
});
const task = (id: string, more: Partial<Task> = {}): Task => ({
  id,
  title: "Task " + id,
  url: "",
  relations: { blockedBy: relation(0), blocking: relation(0) },
  openSubtasks: 0,
  ...more,
});
const unblocks = (open: number, completed = 0): Partial<Task> => ({
  relations: { blockedBy: relation(0), blocking: relation(open, completed) },
});
const blocked: Partial<Task> = {
  relations: { blockedBy: relation(1), blocking: relation(0) },
};
const view = (tasks: Task[], more: Partial<Snapshot> = {}): Snapshot => ({
  agents: [],
  issues: [],
  prs: [],
  errors: {},
  tasks,
  ...more,
});
const next = (tasks: Task[], more?: Partial<Snapshot>, busy: string[] = []) =>
  upNext(view(tasks, more), new Set(busy), now);
const ids = (...args: Parameters<typeof next>) =>
  next(...args).ready.map((s) => s.task.id);

test("The earliest due date comes first, then what unblocks the most, then the order of the list", () => {
  assert.deepEqual(
    ids([
      task("1"),
      task("example/notes#2"),
      task("3", unblocks(1, 3)),
      task("example/notes#4", unblocks(2)),
      task("5", { due: "2026-03-20" }),
      task("6", { due: "2026-03-12" }),
      task("example/notes#7", { due: "2026-03-12", ...unblocks(1) }),
      task("8", { due: "2026-03-01" }),
      task("9", { due: "2026-02-01" }),
    ]),
    [
      "9",
      "8",
      "example/notes#7",
      "6",
      "5",
      "example/notes#4",
      "3",
      "1",
      "example/notes#2",
    ],
  );
});

test("Each suggestion says why", () => {
  const cases: [Partial<Task>, string, boolean?][] = [
    [{ due: "2026-03-08" }, "Overdue by 2 days", true],
    [{ due: "2026-03-09" }, "Overdue by 1 day", true],
    [{ due: "2026-03-10" }, "Due today"],
    [{ due: "2026-03-11" }, "Due tomorrow"],
    [{ due: "2026-03-15" }, "Due in 5 days"],
    [unblocks(1, 1), "Unblocks 1 task"],
    [unblocks(2), "Unblocks 2 tasks"],
    [unblocks(0, 1), "Next in its project"],
    [
      { due: "2026-03-08", ...unblocks(2) },
      "Overdue by 2 days · Unblocks 2 tasks",
      true,
    ],
  ];
  for (const [more, reason, overdue = false] of cases) {
    const [found] = next([task("1", more)]).ready;
    assert.deepEqual([found?.reason, found?.overdue], [reason, overdue]);
  }
});

test("Only a task of the owner that can start now is suggested", () => {
  const tasks = [
    task("1"),
    task("2", blocked),
    task("3"),
    task("4", { linkedOnly: true }),
    task("5", { linkedOnly: true, ...blocked }),
    task("6", { openSubtasks: 1 }),
    task("7", { completed: true }),
  ];
  const { ready, ...rest } = next(tasks, {}, ["3"]);
  assert.deepEqual(
    ready.map((s) => s.task.id),
    ["1"],
  );
  assert.deepEqual(rest, { blocked: 1, incomplete: false });
});

test("The list says when Ducky could not check everything", () => {
  const incomplete = (...args: Parameters<typeof next>) =>
    next(...args).incomplete;
  const unknown = task("1", { openSubtasks: undefined });
  assert.deepEqual(ids([unknown]), []);
  assert.equal(incomplete([unknown]), true);
  // It could not be suggested anyway.
  assert.equal(incomplete([unknown], {}, ["1"]), false);
  assert.equal(incomplete([task("1", { relations: undefined })]), true);
  // A task that it could not read may be all that blocks this one.
  const unread = (open: number): Partial<Task> => ({
    relations: { blockedBy: relation(open, 1, 1), blocking: relation(0) },
  });
  assert.deepEqual(ids([task("1", unread(0))]), []);
  assert.equal(incomplete([task("1", unread(0))]), true);
  assert.equal(incomplete([task("1", unread(1))]), false);
  assert.equal(incomplete([task("1", unread(0))], {}, ["1"]), false);
  assert.equal(
    incomplete([task("1", { ...unread(0), openSubtasks: 1 })]),
    false,
  );
  // So may a linked pull request, unless it is known to be open.
  const linked = { prUrls: ["https://github.com/example/tools/pull/9"] };
  assert.equal(incomplete([task("1", linked)]), false);
  const unsure = task("1", { ...linked, prsUnchecked: true });
  assert.deepEqual(ids([unsure]), []);
  assert.equal(incomplete([unsure]), true);
  assert.equal(incomplete([{ ...unsure, ...blocked }]), false);
  const failed = ["asana", "githubTasks", "paseo", "orca", "github"] as const;
  for (const source of failed)
    assert.equal(incomplete([], { errors: { [source]: "Failed" } }), true);
  assert.equal(incomplete([], { errors: { vitals: "Failed" } }), false);
});

test("A day starts at midnight here, also when the clocks change", () => {
  const reason = (due: string, at: Date) =>
    upNext(view([task("1", { due })]), new Set(), at).ready[0]?.reason;
  const cases: [string, Date, string][] = [
    ["2026-03-10", new Date(2026, 2, 10, 0, 0), "Due today"],
    ["2026-03-10", new Date(2026, 2, 10, 23, 59), "Due today"],
    ["2026-03-10", new Date(2026, 2, 11, 0, 0), "Overdue by 1 day"],
    ["2026-03-30", new Date(2026, 2, 28, 23, 59), "Due in 2 days"],
    ["2026-03-30", new Date(2026, 2, 29, 0, 0), "Due tomorrow"],
    ["2026-03-28", new Date(2026, 2, 30, 0, 0), "Overdue by 2 days"],
  ];
  for (const [due, at, expected] of cases)
    assert.equal(reason(due, at), expected);
});
