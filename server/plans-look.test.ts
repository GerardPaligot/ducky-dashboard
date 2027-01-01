import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext } from "./context.ts";
import { automatic, world } from "./workflows.fixture.ts";

test("A check of each minute whose list is older than the one of a signal leaves the plan", async (t) => {
  const w = await world(t, automatic);
  const request = await w.plan("earlier");
  const ducky = createContext(w.services, "https://ducky.example.com");
  t.after(() => ducky.close());
  const { id } = (await w.read()).projects![0];
  const list = await ducky.listedFor(id);
  await ducky.planner.check(request.requestId, async () => list);
  w.end("earlier");
  const ended = await ducky.listedFor(id);
  const isStarted = () =>
    w.state.started.some((s) => s.requestId === request.requestId);
  await ducky.planner.tick(async () => ({ ...ended, at: list.at - 1 }));
  assert.equal(isStarted(), false);
  await ducky.planner.tick(async () => ({ ...ended, at: list.at }));
  assert.equal(isStarted(), true);
});
