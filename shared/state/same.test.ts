import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { forOverview, withPaths } from "../history.ts";
import { taskAnswer, needsAnswer, workAnswer, isRefusal } from "./answers.ts";
import { needs, waitsSince } from "./needs.ts";
import { withHistory } from "./page.ts";
import { stageOf } from "./stage.ts";
import { subjectOf } from "./stage-subject.ts";
import { busyTasks, key } from "./work.ts";
import { historyOfTask, savedOf, world } from "./world.fixture.ts";

// The overview leaves things out. What it leaves out can never change an answer.
const made = world();
const small = withPaths(forOverview(made.whole));
const forms = [
  savedOf(made, () => small),
  savedOf(made, (data) => data),
] as const;
const now = Date.now();
const ids = [undefined, ...made.whole.projects!.map((p) => p.id)];

test("The small form has the same needs", () => {
  const said = [small, made.whole].map((data) => {
    const { count, groups, outside, waiting } = needs(data);
    const items = [...groups.flatMap((g) => g.items), ...waiting, ...outside];
    return {
      count,
      items: items.map((item) => [
        ...[key(item.entry), item.reason, item.tone],
        waitsSince(item, data),
      ]),
    };
  });
  assert.ok(said[0].items.length > 40);
  assert.deepEqual(said[0], said[1]);
  for (const id of ids) {
    const [first, second] = forms.map((saved) => needsAnswer(saved, id, now));
    assert.deepEqual(first, second);
  }
});

test("The small form has the same work", async () => {
  for (const id of ids) {
    const [first, second] = forms.map((saved) => workAnswer(saved, id, now));
    assert.deepEqual(first, second);
    if (id === undefined || isRefusal(first)) continue;
    for (const { id: task } of first.projects[0].tasks) {
      const [one, other] = forms;
      assert.deepEqual(
        await taskAnswer(one, task, id, now),
        await taskAnswer(other, task, id, now),
        task,
      );
    }
  }
});

// The small form leaves the reports out, and the history of the task has them.
test("With its history, the small form has the same lines", () => {
  for (const task of made.whole.tasks) {
    const [first, second] = [small, made.whole].map((data) => {
      const known = withHistory(data, historyOfTask(made.whole, task.id));
      const own = known.tasks.find((t) => t.id === task.id)!;
      const subject = subjectOf(
        { task: own },
        {
          ...{ view: known, overview: known, pulls: known.prs },
          busy: busyTasks(known, known),
        },
      );
      const { lines } = stageOf(subject);
      return lines.find((line) => line.id === "reports");
    });
    assert.deepEqual(first, second, task.id);
  }
});
