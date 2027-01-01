import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { read } from "../../browser/demo/state.ts";
import { overviewOf } from "./held.ts";
import { onSplitCard } from "./splits.fixture.ts";
import { subjectOf } from "./stage-subject.ts";
import { stageOf } from "./stage.ts";
import { endNote } from "./task-ends.ts";
import { busyTasks, queue, taskNote } from "./work.ts";

test("every task of the demo says on its screen what the lists say", () => {
  const overview = read();
  const lists = [
    { view: overview, tasks: overview.tasks },
    ...(overview.projects ?? []).map((p) => {
      const tasks = overview.tasks.filter((t) =>
        overview.workflows?.runs.some(
          (r) => r.projectId === p.id && r.taskId === t.id,
        ),
      );
      const view = { ...overview, ...overviewOf(overview, tasks, p.id) };
      return { view: { ...view, tasks: overview.tasks }, tasks };
    }),
  ];
  const seen = new Set<string>();
  for (const { view, tasks } of lists) {
    const busy = busyTasks(overview, view);
    const needs = queue(view, overview);
    for (const task of tasks) {
      const from = { view, overview, busy, pulls: overview.prs };
      const subject = subjectOf({ task }, from);
      const { free, lines, now, others, path, words } = stageOf(subject);
      seen.add(now.kind);
      const texts = [
        ...[...onSplitCard(task.id, overview), ...(free ? ["Ready"] : [])],
        ...[words.label, ...others.map((o) => o.reason)],
        ...lines.map((l) => l.result),
        // Its own card is above the one of the stage.
        endNote(task.id, overview)?.text,
      ].join(" · ");
      for (const text of taskNote(task, view, busy)?.text.split(" · ") ?? [])
        assert.ok(texts.includes(text), `${task.title}: ${text} in ${texts}`);
      // The first thing of the list about this task is the card.
      const own = needs.filter(
        ({ entry: { kind, value } }) =>
          (kind === "Workflow" || kind === "Design") &&
          value.taskId === task.id,
      );
      for (const { reason } of own)
        assert.ok(
          texts.includes(reason) || reason === "To try yourself",
          task.title,
        );
      if (own.length && !others.length)
        assert.ok(["run", "design"].includes(now.kind), task.title);
      assert.ok((path ?? []).filter((p) => p.state === "you").length <= 1);
      assert.equal(new Set(lines.map((l) => l.id)).size, lines.length);
    }
  }
  assert.ok(seen.size > 5, [...seen].join(", "));
});
