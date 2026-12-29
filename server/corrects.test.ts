import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setPlace } from "./local.fixture.ts";
import { studio } from "./designs.fixture.ts";
import { after, leadWorld, step } from "./roadmaps.fixture.ts";
import { automatic, world, type World } from "./workflows.fixture.ts";

const choose = (w: Pick<World, "post" | "root">, corrects?: "bugs") =>
  setPlace(w, { in: "github", corrects });

// What Ducky keeps of the choice for the workflow of each task.
function kept({ dbPath }: Pick<World, "dbPath">) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const rows = db
    .prepare("SELECT record ->> '$.corrects' AS corrects FROM workflowRuns")
    .all();
  db.close();
  return rows.map((r) => r.corrects);
}

test("A task keeps what the project corrected at its start", async (t) => {
  const w = await world(t, automatic);
  await w.launch();
  await choose(w, "bugs");
  await w.launch(w.approved({ taskId: "example/app#2" }));
  await choose(w);
  assert.deepEqual(kept(w).sort(), ["all", "bugs"]);
});

test("An agent that starts later takes the choice of its start, like the conditions", async (t) => {
  const w = await world(t, automatic);
  await w.plan("before", w.approved());
  await choose(w, "bugs");
  w.end("before");
  for (const _ of [1, 2]) await w.observe();
  assert.deepEqual(kept(w), ["bugs"]);
});

for (const [before, changed] of [
  ["bugs", undefined],
  [undefined, "bugs"],
] as const) {
  const name = before ?? "all";
  test(`An approved step of a plan keeps "${name}", after the project changed it`, async (t) => {
    const l = await leadWorld(t, automatic);
    await choose(l.w, before);
    await l.run([step(1), step(2, { after: after(["step-1", "finished"]) })]);
    await choose(l.w, changed);
    const { launchId } = await l.step(1);
    l.w.end(l.w.agent(launchId));
    for (const _ of [1, 2]) await l.w.observe();
    assert.deepEqual(kept(l.w), [name, name]);
  });

  test(`A task with a design keeps "${name}" from the start of its design`, async (t) => {
    const s = await studio(t, { settings: automatic });
    await choose(s, before);
    await s.start();
    await choose(s, changed);
    s.write("# Plan\n\nKeep it small.\n");
    s.rest();
    await s.observe();
    assert.equal((await s.approve()).status, 200);
    assert.deepEqual(kept(s), [name]);
  });
}
