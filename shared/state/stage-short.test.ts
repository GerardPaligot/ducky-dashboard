import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { answer } from "../../browser/demo/server.ts";
import { withPaths } from "../history.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { pageOf } from "./page.ts";
import { subjectOf } from "./stage-subject.ts";
import { stageOf } from "./stage.ts";
import { busyTasks, queue } from "./work.ts";

const read = async (path: string): Promise<Snapshot> =>
  withPaths(await (await answer(path)).json());

test("A list gets the same state of each task, without the lines", async () => {
  const overview = await read("/api/page/overview");
  let count = 0;
  for (const project of overview.projects!) {
    const listed = await read("/api/page/project?id=" + project.id);
    const view = pageOf(overview, listed, project.id);
    const from = {
      ...{ view, overview, project, busy: busyTasks(overview, view) },
      pulls: [...view.prs, ...overview.prs],
    };
    const queued = queue(view, overview);
    for (const task of view.tasks) {
      const { lines, ...whole } = stageOf(subjectOf({ task }, from));
      const { lines: none, ...short } = stageOf(
        { ...subjectOf({ task }, from), queued },
        { short: true },
      );
      const { queued: _, ...subject } = short.subject;
      assert.deepEqual({ ...short, subject }, whole, task.title);
      assert.deepEqual(none, []);
      if (lines.length) count++;
    }
  }
  assert.ok(count > 10, `${count} tasks with lines`);
});
