import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isNewer,
  knownPull,
  knownTask,
  newerPull,
  newerTask,
  type Known,
} from "./latest.ts";
import { type PR } from "./schema/pulls.ts";
import { type Task } from "./schema/tasks.ts";

const day = (n: number) => `2026-01-0${n}T10:00:00.000Z`;

const pr = (more: Partial<PR> = {}): PR => ({
  ...{ number: 1, title: "Change", branch: "topic", review: "pending" },
  url: "https://github.com/example/app/pull/1",
  ...more,
});

const task = (more: Partial<Task> = {}): Task => ({
  ...{ id: "example/app#1", title: "Task" },
  url: "https://github.com/example/app/issues/1",
  ...more,
});

const orders = <T>(items: T[]): T[][] =>
  items.length < 2
    ? [items]
    : items.flatMap((item, i) =>
        orders(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest]),
      );

// The state that stays after these arrived one after the other.
const settled = <T>(reads: Known<T>[]) =>
  reads.reduce((kept, next) => (isNewer(next, kept) ? next : kept));

test("In every order of three reads, the same state stays", () => {
  const pulls = [
    pr({ updatedAt: day(1), readAt: 300, title: "first" }),
    pr({ updatedAt: day(2), readAt: 100, title: "second" }),
    pr({ updatedAt: day(2), readAt: 200, title: "third" }),
  ].map(knownPull);
  const tasks = [
    task({ changedAt: day(1), readAt: 300, title: "first" }),
    task({ changedAt: day(2), readAt: 100, title: "second" }),
    task({ changedAt: day(2), readAt: 200, title: "third" }),
  ].map(knownTask);
  for (const reads of orders(pulls)) assert.equal(settled(reads), pulls[2]);
  for (const reads of orders(tasks)) assert.equal(settled(reads), tasks[2]);
});

test("A merged pull request in an older list does not return, until it is reopened", () => {
  const end: Known<PR> = { ended: true, readAt: 200, changedAt: day(2) };
  for (const older of [
    pr({ updatedAt: day(2), readAt: 100 }),
    pr({ updatedAt: day(1), readAt: 300 }),
    pr({ readAt: 300 }),
  ])
    assert.equal(newerPull(older, end), undefined);
  const reopened = pr({ updatedAt: day(3), readAt: 300 });
  assert.equal(newerPull(reopened, end), reopened);
});

test("The winner keeps what depends on the list, and what it did not read", () => {
  const own = pr({
    ...{ updatedAt: day(1), mine: true, taskId: "example/app#1" },
    ...{ unresolved: 2, mergeState: "blocked", ci: "failed" },
  });
  const known = knownPull(pr({ updatedAt: day(2), readAt: 5 }));
  assert.deepEqual(newerPull(own, known), {
    ...pr({ updatedAt: day(2), readAt: 5 }),
    ...{ mine: true, taskId: "example/app#1" },
    ...{ unresolved: 2, mergeState: "blocked" },
  });
  const listed = task({ changedAt: day(1), openSubtasks: 1, project: "List" });
  const closed = knownTask(task({ changedAt: day(2), completed: true }));
  assert.deepEqual(newerTask(listed, closed), {
    ...task({ changedAt: day(2), completed: true, linkedOnly: true }),
    ...{ openSubtasks: 1, project: "List" },
  });
});

test("An approval that a newer read did not get stays", () => {
  const before = knownPull(pr({ approved: true }));
  assert.equal(newerPull(pr({ readAt: 2000 }), before)!.approved, true);
  const lost = pr({ approved: false, readAt: 2000 });
  assert.equal(newerPull(lost, before)!.approved, false);
});
