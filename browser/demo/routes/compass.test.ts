import "../../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compassView,
  type CompassView,
} from "../../../shared/schema/compass.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { answer } from "../server.ts";

const projectId = "plants";

const read = async () =>
  (await (
    await answer("/api/page/principles?project=" + projectId)
  ).json()) as CompassView;

const ask = async (value: unknown) =>
  (
    await answer("/api/page/change-principles", {
      method: "POST",
      body: JSON.stringify(value),
    })
  ).status;

const head = async () =>
  (
    (await (await answer("/api/page/overview")).json()) as Snapshot
  ).compass!.find((c) => c.projectId === projectId)!;

test("the demo proposes what Ducky would take, and tests it with two agents", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(await ask({ type: "propose", projectId }), 200);
  assert.equal((await head()).state, "working");
  t.mock.timers.tick(4000);
  assert.deepEqual(
    [(await head()).state, (await head()).waits],
    ["proposed", 4],
  );
  const view = await read();
  // The projects of the demo have a name as their ID.
  const id = crypto.randomUUID();
  compassView.parse({
    ...{ ...view, projectId: id },
    proposal: { ...view.proposal!, projectId: id },
  });
  const goal = view.proposal!.goals.at(-1)!;
  const decide = {
    ...{ type: "decide", id: view.proposal!.id, line: goal.id },
    answer: "accepted",
  };
  assert.equal(await ask(decide), 409);
  const fields = { ...goal.fields, target: "30 MB" };
  assert.equal(await ask({ ...decide, fields }), 200);
  assert.equal((await head()).waits, 3);

  assert.equal(await ask({ type: "test", projectId }), 200);
  assert.equal((await head()).test, "writing");
  t.mock.timers.tick(4000);
  assert.equal((await head()).test, "testing");
  t.mock.timers.tick(4000);
  assert.equal((await head()).test, "done");
});
