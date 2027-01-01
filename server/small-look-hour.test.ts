import "../testing/setup.ts";
// What an hour of looks costs while a bot works, counted and not timed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { followed } from "./look.fixture.ts";
import { memory } from "./repositories.fixture.ts";

test("An hour of looks asks each tool for its short list, and nothing else", async (t) => {
  const { w, code } = await followed(t);
  const asked: string[] = [];
  const services = w.services as unknown as Record<string, unknown>;
  for (const [name, call] of Object.entries(services))
    if (typeof call === "function" && /^(read|search)/.test(name))
      services[name] = (...given: unknown[]) => {
        asked.push(name);
        return call.apply(services, given);
      };
  await w.observe();
  assert.ok(asked.length > 0);
  // The conversation with the Chief of Staff ended its first turn, which the first looks see.
  await w.glances();
  // An end that young is checked once more after a minute.
  t.mock.timers.tick(120_000);
  await w.glances();
  asked.length = 0;
  memory.asked();
  const before = { ...w.state.calls };

  for (let second = 0; second < 3600; second += 5) {
    t.mock.timers.tick(5000);
    await w.glances();
  }
  assert.deepEqual(w.state.calls, { ...before, glance: before.glance + 720 });
  assert.deepEqual(memory.asked(), []);
  assert.deepEqual(asked, []);

  // One end sends one message. Once its author works again, the looks cost nothing more.
  await code();
  await w.glances();
  assert.equal(w.state.sent.length, 1);
  for (let second = 0; second < 240; second += 5) {
    t.mock.timers.tick(5000);
    await w.glances();
  }
  const { inventory } = w.state.calls;
  for (let second = 0; second < 600; second += 5) {
    t.mock.timers.tick(5000);
    await w.glances();
  }
  assert.equal(w.state.calls.inventory, inventory);
  assert.equal(w.state.sent.length, 1);
});
