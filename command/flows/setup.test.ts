import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { taskId, world } from "../../server/workflows.fixture.ts";
import { flow, terminal, twice } from "../flow.fixture.ts";

test("An empty Ducky gets a project, a bot and a workflow, and starts a task", async (t) => {
  const w = await world(t);
  w.state.listed = true;
  const { act, ducky } = terminal(w);
  await act("set", "workflow.on", "off");
  for (const { name } of w.bots) await twice(act, "bot", "delete", name);
  await twice(act, "project", "remove", w.project.name);
  assert.match(await ducky("project"), /Ducky has no project yet\./);

  await twice(act, "project", "add", w.root);
  assert.match(await ducky("project"), /example\/app/);
  await twice(act, "bot", "add", "implementer", "Mason");
  await twice(act, "bot", "add", "reviewer", "Lens");
  await act("set", "limits.reviewers", "2");
  await twice(act, "set", "workflow.review", "Lens");
  await twice(act, "set", "workflow.on", "on");

  const path = join(folder("setup"), "app.json");
  await ducky("setup", "export", path);
  const { bots, settings } = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(
    bots.map((b: { name: string }) => b.name),
    ["Mason", "Lens"],
  );
  assert.deepEqual(
    [settings["workflow.review"], settings["limits.reviewers"]],
    [["Lens"], "2"],
  );

  const [project] = (await w.get("known")).body.projects;
  const f = await flow({ ...w, project }, taskId);
  const { ids } = await f.step("start", "1", "--bot", "Mason");
  assert.deepEqual(
    w.state.started.map((s) => s.requestId),
    [ids.launch],
  );
  const { label } = await f.state();
  assert.equal(label, "Writing the code");
});
