import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type Assignment } from "../shared/schema/launch.ts";
import { world } from "./workflows.fixture.ts";

test("Each check notes when an agent waits for the owner, goes on and rests", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  const agent = w.agent(request.requestId);
  const noted = () => {
    const db = new DatabaseSync(w.dbPath);
    const { record } = db
      .prepare("SELECT record FROM assignments WHERE requestId=?")
      .get(request.requestId) as { record: string };
    db.close();
    const { answeredAt, rests, waitsForYou } = JSON.parse(record) as Assignment;
    return { answeredAt, rests, waitsForYou };
  };
  const nothing = {
    answeredAt: undefined,
    rests: undefined,
    waitsForYou: undefined,
  };
  await w.observe();
  assert.deepEqual(noted(), nothing);
  w.set(agent, { status: "waiting" });
  await w.observe();
  assert.deepEqual(noted(), { ...nothing, waitsForYou: true });
  w.pass(60);
  w.set(agent, { status: "running" });
  await w.observe();
  const { answeredAt, ...more } = noted();
  assert.deepEqual(more, { rests: undefined, waitsForYou: undefined });
  // The hour before the answer was the time of the owner.
  assert.ok(answeredAt && Date.now() - Date.parse(answeredAt) < 60_000);
  w.end(agent);
  await w.observe();
  assert.deepEqual(noted(), {
    answeredAt,
    rests: true,
    waitsForYou: undefined,
  });
});
