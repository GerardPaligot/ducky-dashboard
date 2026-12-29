import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { alone, start } from "./costs.fixture.ts";
import { claudeCompaction } from "./records.fixture.ts";
import { type World } from "./workflows.fixture.ts";

type Counting = Awaited<ReturnType<typeof start>>["c"];

const contexts = async (c: Counting) =>
  (await c.task()).agents.map((a) => [a.largest, a.compactions]);

const launched = async (w: World) => w.agent((await alone(w)).requestId);

// As an older Ducky left the database: it knows where each read ended, and nothing of the
// compactions.
function forget(w: World) {
  const db = new DatabaseSync(w.dbPath);
  db.exec(`
    DELETE FROM costCompactions;
    DELETE FROM costContexts;
    UPDATE costFiles SET state = json_remove(state, '$.compactions');
  `);
  db.close();
}

test("The largest context is that of one request, with what it leaves in the cache", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  c.spend(agent, 1, { input: 1, read: 20, written: 300, long: 4_000 });
  assert.deepEqual(await contexts(c), [[4_321, 0]]);
  // A smaller one changes nothing, also at another hour and with another model.
  const at = new Date(Date.now() - 2 * 3_600_000).toISOString();
  c.spend(agent, 1, { read: 9, model: "claude-opus-5-6" });
  c.spend(agent, 1, { read: 4_000, at });
  assert.deepEqual(await contexts(c), [[4_321, 0]]);
});

test("The compactions of an agent are counted, without those of its helper agents", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  c.spend(agent, 1, { read: 100 });
  c.f.add(c.f.claude(agent), claudeCompaction(), claudeCompaction());
  assert.deepEqual(await contexts(c), [[100, 2]]);
  c.spend(agent, 1, { inside: "agent-x", read: 900 });
  c.f.add(c.f.claude(agent, "agent-x"), claudeCompaction());
  // One that it started in its tool.
  c.state.known.set("child", { parentId: agent });
  c.spend("child", 1, { read: 800 });
  c.f.add(c.f.claude("child"), claudeCompaction());
  assert.deepEqual(await contexts(c), [[100, 2]]);
  // They stay after a restart, and none counts twice.
  await w.restart();
  assert.deepEqual(await contexts(c), [[100, 2]]);
  c.f.add(c.f.claude(agent), claudeCompaction());
  assert.deepEqual(await contexts(c), [[100, 3]]);
});

test("After an update, the old records are read once more for their compactions", async (t) => {
  const { w, c } = await start(t);
  const [kept, gone] = [await launched(w), await launched(w)];
  for (const agent of [kept, gone]) {
    c.spend(agent, agent === kept ? 2 : 1, { read: 100 });
    c.f.add(c.f.claude(agent), claudeCompaction());
  }
  assert.deepEqual(await contexts(c), [
    [100, 1],
    [100, 1],
  ]);
  const before = (await c.task()).total;
  forget(w);
  c.f.remove(c.f.claude(gone));
  await w.restart();
  // Nobody knows how often the second one was compacted, and its cost stays.
  assert.deepEqual(await contexts(c), [
    [100, 1],
    [100, undefined],
  ]);
  assert.deepEqual((await c.task()).total, before);
  assert.equal(before.partial, undefined);
});

test("A compaction with another format leaves their number unknown, not 0", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  c.spend(agent, 1, { read: 100 });
  assert.deepEqual(await contexts(c), [[100, 0]]);
  c.f.add(c.f.claude(agent), claudeCompaction().replace("uuid", "id"));
  assert.deepEqual(await contexts(c), [[100, undefined]]);
});

test("An agent whose record cannot be found has neither number", async (t) => {
  const { w, c } = await start(t);
  c.state.known.set(await launched(w), {});
  assert.deepEqual(await contexts(c), [[undefined, undefined]]);
});

test("A tool that does not answer leaves the numbers that were known", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  c.spend(agent, 1, { read: 100 });
  c.f.add(c.f.claude(agent), claudeCompaction());
  await c.task();
  c.state.unread.add(agent);
  assert.deepEqual(await contexts(c), [[100, 1]]);
  c.state.broken = true;
  assert.deepEqual(await contexts(c), [[100, 1]]);
});

test("An answer that is not whole does not make the compactions known", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  c.spend(agent, 1, { read: 100 });
  c.f.add(c.f.claude(agent), claudeCompaction());
  await c.task();
  forget(w);
  c.state.unread.add(agent);
  await w.restart();
  assert.deepEqual(await contexts(c), [[100, undefined]]);
  c.state.unread.clear();
  assert.deepEqual(await contexts(c), [[100, 1]]);
});

test("A new conversation that cannot be read leaves what was known", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  c.spend(agent, 1, { read: 100 });
  c.f.add(c.f.claude(agent), claudeCompaction());
  await c.task();
  c.state.known.set(agent, { sessions: [agent, "next"] });
  // A folder has no lines, whoever runs this.
  mkdirSync(c.f.claude("next"));
  assert.deepEqual(await contexts(c), [[100, 1]]);
  rmSync(c.f.claude("next"), { recursive: true });
  // Neither does a folder of records that cannot be listed say that it is gone.
  const root = join(c.f.home, ".claude/projects");
  renameSync(root, root + "-kept");
  symlinkSync(root, root);
  assert.deepEqual(await contexts(c), [[100, 1]]);
  rmSync(root);
  renameSync(root + "-kept", root);
  assert.deepEqual(await contexts(c), [[100, undefined]]);
});

test("An agent with only a compaction is unknown, and not free", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  c.state.known.set(agent, {});
  c.f.add(c.f.claude(agent), claudeCompaction());
  assert.deepEqual(await contexts(c), [[undefined, undefined]]);
  assert.equal((await c.task()).agents[0].cost, undefined);
});

test("A period has only the contexts and the compactions of its days", async (t) => {
  const { w, c } = await start(t);
  const agent = await launched(w);
  const daysAgo = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString();
  c.spend(agent, 1, { read: 900, at: daysAgo(10) });
  c.f.add(c.f.claude(agent), claudeCompaction({ at: daysAgo(10) }));
  c.spend(agent, 1, { read: 100, at: daysAgo(1) });
  c.f.add(c.f.claude(agent), claudeCompaction({ at: daysAgo(1) }));
  const { periods } = await c.project();
  const usual = (days?: number) =>
    periods
      .find((p) => p.days === days)!
      .bots.map((b) => [b.largest, b.compactions]);
  assert.deepEqual(usual(7), [[100, 1]]);
  assert.deepEqual(usual(30), [[900, 2]]);
});
