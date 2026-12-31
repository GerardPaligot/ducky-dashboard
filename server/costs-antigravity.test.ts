import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { alone, million, start } from "./costs.fixture.ts";
import { createCosts } from "./costs.ts";
import { antigravityHome } from "./readers/antigravity.fixture.ts";
import { openStores } from "./storage/index.ts";

// An agent of Antigravity, whose conversation has the ID of the agent.
async function agentOf(t: TestContext) {
  const { w, c } = await start(t);
  const { requestId } = await alone(w);
  const agent = w.agent(requestId);
  c.state.known.set(agent, { provider: "antigravity" });
  return { agent, c, f: antigravityHome(c.f.home), requestId, w };
}

const at = Date.now() - 3_600_000;
const request = (id: string, answer = 0) => ({
  ...{ id: `request:${id};`, input: 100_000, read: 200_000, answer },
});

test("A task has the cost of Antigravity, which stays after its record is gone", async (t) => {
  const { agent, c, f, w } = await agentOf(t);
  f.write(agent, (conversation) =>
    conversation
      .ask(0, request("a", 100_000), { at })
      .ask(1, { ...request("b"), input: 300_000 }, { at })
      .step(2, { type: 23, at, request: { ...request("c"), model: 9 } }),
  );
  f.write("helper", (conversation) =>
    conversation.ask(0, request("d", 50_000), { at }),
  );
  f.summaries({ id: "helper", spawner: agent }).close();
  const cost = await c.task();
  const [own] = cost.agents;
  assert.deepEqual(own.models, ["gemini-4-neon"]);
  assert.deepEqual([own.started, own.largest], [1, 500_000]);
  // No record says them, so they are not 0.
  assert.equal("compactions" in own, false);
  assert.deepEqual(cost.total.tokens, {
    ...{ input: 600_000, output: 150_000, cacheRead: 800_000, cacheWrite: 0 },
  });
  // $3, $15 and $0.15 for a million tokens, without the request that has no model.
  const amount = 0.5 * 3 + 0.15 * 15 + 0.6 * 0.15;
  assert.ok(Math.abs(cost.total.amount! - amount) < 1e-9);
  assert.deepEqual(cost.total.unpriced, [
    { model: "unknown", tokens: 300_000 },
  ]);
  assert.equal(cost.total.partial, true);
  rmSync(f.folder, { recursive: true });
  assert.deepEqual(await c.task(), cost);
  await w.restart();
  assert.deepEqual(await c.task(), cost);
});

test("An agent of Antigravity without a request is unknown, never 0", async (t) => {
  const { agent, c, f } = await agentOf(t);
  f.write(agent, (conversation) => conversation.step(0, { type: 14, at }));
  const { agents, total } = await c.task();
  assert.deepEqual([agents[0].cost, total.amount], [undefined, undefined]);
  assert.equal(total.partial, true);
});

test("After an unknown format, what was read stays and nothing waits", async (t) => {
  const { agent, c, f, requestId, w } = await agentOf(t);
  f.write(agent, (conversation) =>
    conversation.ask(0, request("a", million), { at }),
  );
  assert.equal((await c.task()).total.partial, undefined);
  // Another tool is not touched.
  const other = w.agent((await alone(w)).requestId);
  c.spend(other, 2);
  const list = f.summaries({ id: agent });
  for (const change of [
    // First the conversation, then the list of them.
    () => f.write(agent, (conversation) => conversation.step(1, { at })),
    () => list.exec("ALTER TABLE conversation_summaries DROP COLUMN battle_id"),
  ]) {
    change();
    const { agents } = await c.task();
    const cost = (id: string) => agents.find((a) => a.agentId === id)!.cost!;
    assert.equal(cost(agent).tokens.output, million);
    assert.equal(cost(agent).partial, true);
    assert.deepEqual([cost(other).amount, cost(other).partial], [2, undefined]);
    const stores = openStores(w.dbPath);
    const costs = createCosts(w.services, stores, () => true);
    assert.equal(await costs.readLaunches([requestId]), true);
    costs.close();
    stores.close();
  }
  list.close();
});

test("A request that waits for its name makes the cost incomplete", async (t) => {
  const { agent, c, f, requestId, w } = await agentOf(t);
  const recent = Date.now() - 60_000;
  const next = { ...request("b"), model: 8 };
  f.write(agent, (conversation) =>
    conversation.ask(0, request("a"), { at }).step(1, {
      ...{ at: recent, request: next },
    }),
  );
  const { total } = await c.task();
  assert.deepEqual([total.tokens.input, total.partial], [100_000, true]);
  const stores = openStores(w.dbPath);
  const costs = createCosts(w.services, stores, () => true);
  assert.equal(await costs.readLaunches([requestId]), false);
  f.write(agent, (conversation) => conversation.row(1, [next]));
  const after = await c.task();
  assert.deepEqual(
    [after.total.tokens.input, after.total.partial],
    [200_000, undefined],
  );
  assert.equal(await costs.readLaunches([requestId]), true);
  costs.close();
  stores.close();
});

test("A helper agent whose record is gone makes the cost incomplete, unless it was read", async (t) => {
  const { agent, c, f } = await agentOf(t);
  f.write(agent, (conversation) => conversation.ask(0, request("a"), { at }));
  f.summaries({ id: "helper", spawner: agent }).close();
  assert.equal((await c.task()).total.partial, true);
  f.write("helper", (conversation) =>
    conversation.ask(0, request("b"), { at }),
  );
  const whole = await c.task();
  assert.deepEqual(
    [whole.total.tokens.input, whole.total.partial],
    [200_000, undefined],
  );
  rmSync(f.path("helper"));
  assert.deepEqual(await c.task(), whole);
});
