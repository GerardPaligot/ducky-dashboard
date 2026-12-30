import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ShownOutside } from "../../shared/schema/outside.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { changesOf, outsideNeeds, outsideOf } from "./outside.ts";
import { overviewOf } from "./held.ts";
import { upNext } from "./next.ts";
import { queue, taskNote } from "./work.ts";

const at = "2026-01-02T10:00:00.000Z";
const taskId = "example/app#7";

const task: Task = {
  ...{ id: taskId, title: "Add a clock", url: "", author: "sample-visitor" },
  outside: { editedAt: at },
};

const overview = (
  outside: Partial<ShownOutside>,
  more: Partial<Snapshot> = {},
): Snapshot => ({
  ...{ agents: [], errors: {}, prs: [], tasks: [task] },
  outside: { asked: [], confirmed: [], ...outside },
  ...more,
});

const confirmed = { taskId, title: task.title, editedAt: at, confirmedAt: at };
const asked = { taskId, title: task.title, author: "sample-visitor", at };

test("a task from outside says if the owner confirmed its text", () => {
  const stateWith = (known: ShownOutside["confirmed"]) =>
    outsideOf(task, overview({ confirmed: known }));
  assert.equal(stateWith([]), "unread");
  assert.equal(stateWith([confirmed]), "confirmed");
  assert.equal(stateWith([{ ...confirmed, title: "Before" }]), "changed");
  assert.equal(stateWith([{ ...confirmed, editedAt: undefined }]), "changed");
  // The confirmation of another task says nothing here.
  assert.equal(
    stateWith([{ ...confirmed, taskId: "example/app#8" }]),
    "unread",
  );
  const { outside: _, ...inside } = task;
  assert.equal(
    outsideOf(inside, overview({ confirmed: [confirmed] })),
    undefined,
  );
});

test("a start that waits for the confirmation is once in what needs the owner", () => {
  const items = (more?: Partial<Snapshot>) =>
    queue(overview({ asked: [asked] }, more)).map((item) => item.reason);
  assert.deepEqual(items(), ["Confirm its text"]);
  assert.deepEqual(queue(overview({})), []);
  // Its workflow already says that it needs the owner.
  const run = {
    ...{ id: "run", taskId, projectId: "app", botIds: [], steps: [] },
    state: { kind: "stopped", reason: "It failed.", at },
  } as unknown as ShownRun;
  const data = overview(
    { asked: [asked] },
    { workflows: { runs: [run] } as unknown as Snapshot["workflows"] },
  );
  assert.deepEqual(outsideNeeds(data), []);
  // A task that no list has is not shown here.
  assert.deepEqual(outsideNeeds({ ...data, tasks: [] }), []);
});

test("a task whose text waits for the owner is not ready", () => {
  const none = { tasks: [], unchecked: 0 };
  const free = {
    ...{ ...task, openSubtasks: 0 },
    relations: { blockedBy: none, blocking: none },
  };
  const says = (view: Snapshot, busy = new Set<string>()) => [
    taskNote(free, view, busy)?.text,
    taskNote(free, view, busy)?.tone,
    upNext({ ...view, tasks: [free] }, busy).ready.length,
  ];
  assert.deepEqual(says(overview({})), ["Confirm its text", "waiting", 0]);
  const changed = [{ ...confirmed, title: "Before" }];
  assert.deepEqual(says(overview({ confirmed: changed })), [
    ...["Confirm its text", "waiting", 0],
  ]);
  assert.deepEqual(says(overview({ confirmed: [confirmed] })), [
    ...["Ready", "done", 1],
  ]);
  // Its agent goes on with the text that it has.
  assert.deepEqual(says(overview({}), new Set([taskId])), [
    ...[undefined, undefined, 0],
  ]);
  // Without the overview, nobody can say it.
  assert.equal(says({ ...overview({}), outside: undefined })[0], "Ready");
  // The page of a project has what only the overview knows.
  const data = overview({ confirmed: [confirmed] });
  assert.deepEqual(overviewOf(data, [free], "app").outside, data.outside);
});

test("the changes of a text keep the order of its lines", () => {
  const text = (...lines: string[]) => ({
    title: "Title",
    body: lines.join("\n"),
  });
  const says = (before: string[], after: string[]) =>
    changesOf(text(...before), text(...after))
      .slice(2)
      .map(
        ({ kind, line }) =>
          ({ same: " ", added: "+", removed: "-" })[kind] + line,
      );
  assert.deepEqual(says(["a", "b", "c"], ["a", "x", "c"]), [
    " a",
    "-b",
    "+x",
    " c",
  ]);
  assert.deepEqual(says(["a"], ["a", "<!-- b -->"]), [" a", "+<!-- b -->"]);
  assert.deepEqual(says(["a", "a", "b"], ["a", "b"]), [" a", "-a", " b"]);
  assert.deepEqual(says(["a", "b"], ["a", "b"]), [" a", " b"]);
  // A title counts too.
  assert.deepEqual(
    changesOf({ title: "A", body: "" }, { title: "B", body: "" }).map(
      (c) => c.kind,
    ),
    ["removed", "added", "same", "same"],
  );
  // Too much to compare: nothing is lost.
  const many = (name: string) =>
    Array.from({ length: 2500 }, (_, i) => name + i);
  const all = says(many("a"), many("b"));
  assert.equal(all.filter((line) => line.startsWith("-")).length, 2500);
  assert.equal(all.filter((line) => line.startsWith("+")).length, 2500);
});
