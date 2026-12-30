import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { now } from "./proposals.ts";
import { wishes } from "./proposals.fixture.ts";

test("Another kind of proposals starts, and its key opens only its own work", async (t) => {
  const { all, engine, keyOf, start } = await wishes(t);
  const { answer, id } = await start();
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(all.get(id)!.state.kind, "working");
  assert.equal(engine.find(keyOf()), id);
  assert.equal(engine.find("another"), undefined);
  assert.equal((await engine.close(id)).status, 409);
});

test("A start that fails leaves nothing behind", async (t) => {
  const { all, g, start } = await wishes(t);
  g.state.accounts = false;
  const { answer } = await start();
  assert.notEqual(answer.status, 200);
  assert.equal(all.size, 0);
});

test("An agent that ends without an answer stops its proposal", async (t) => {
  const { all, ducky, engine, g, start } = await wishes(t);
  const { id } = await start();
  g.end(g.agent(id));
  g.pass(10);
  await engine.follow({ id }, await ducky.directory());
  assert.equal(all.get(id)!.state.kind, "stopped");
  assert.equal((await engine.close(id)).status, 200);
  assert.equal(all.get(id)!.state.kind, "closed");
});

test("Apply keeps the refusals, and gives them back when nothing started", async (t) => {
  const { all, engine, g, refused, start } = await wishes(t);
  const { id } = await start();
  g.end(g.agent(id));
  const wants = ["one", "two"];
  all.set(id, {
    ...{ ...all.get(id)!, wants },
    state: { kind: "proposed", at: now() },
  });
  const launch = crypto.randomUUID();
  const { gate, lesson } = engine.applying(id, launch);
  assert.equal(gate!(), undefined);
  const undo = lesson!.keep();
  assert.equal(all.get(id)!.state.kind, "applied");
  assert.equal(refused.size, 2);
  // The tool can ask a second time.
  assert.equal(gate!(), undefined);
  assert.equal(engine.applying(id, crypto.randomUUID()).gate!(), "Not now.");
  undo();
  assert.equal(all.get(id)!.state.kind, "proposed");
  assert.equal(refused.size, 0);
  all.set(id, { ...all.get(id)!, wants: ["one"] });
  assert.equal(gate!(), "Changed.");
  assert.equal((await engine.close(id)).status, 200);
  assert.deepEqual([...refused.keys()], ["one"]);
});
