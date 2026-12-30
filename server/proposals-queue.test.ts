import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { learnerOf } from "../shared/lessons.ts";
import { now } from "./proposals.ts";
import { createQueue } from "./proposals-queue.ts";
import { wishes, type Refused, type Wish } from "./proposals.fixture.ts";
import { automatic, minute } from "./workflows.fixture.ts";

// An invented kind that starts after three wishes.
async function queued(t: TestContext) {
  const w = await wishes(t, automatic);
  const { deps, ducky, engine, g, store } = w;
  const state = {
    ...{ on: true, wishes: 3, counts: 0, silent: false },
    holds: undefined as string | undefined,
    // Runs while Ducky reads what the agent gets.
    reading: undefined as (() => void) | undefined,
    counting: undefined as (() => void) | undefined,
  };
  const queue = createQueue<Wish, Refused>(
    { ...deps, slots: ducky.slots },
    engine,
    {
      ...{ store, botOf: learnerOf, missing: "Nobody can wish." },
      isOn: () => state.on,
      isAuto: (value) => !!value.auto,
      mayStart: (_, last) => !last || last.state.kind === "closed",
      async isEnough() {
        state.counts++;
        state.counting?.();
        if (state.silent) throw Error("private");
        return state.wishes >= 3;
      },
      holds: async () => state.holds,
      create: (projectId) => ({
        ...{ id: crypto.randomUUID(), projectId, createdAt: now() },
        ...{ wants: [], auto: true },
        state: { kind: "waiting", queue: { since: now() } },
      }),
      async begins() {
        state.reading?.();
        return { wants: ["one"] };
      },
    },
  );
  const last = () => store.of(g.projectId)[0];
  return {
    ...{ ...w, last, queue, state },
    started: () => g.state.started.length,
    async tick(minutes = 0) {
      g.pass(minutes);
      await queue.tick();
      return last()?.state.kind;
    },
    note: () => {
      const { state } = last();
      return state.kind === "waiting" ? state.note : undefined;
    },
  };
}

test("Nothing starts while it is off or has too few events, and one count an hour is enough", async (t) => {
  const q = await queued(t);
  q.state.on = false;
  assert.equal(await q.tick(), undefined);
  assert.equal(q.state.counts, 0);
  Object.assign(q.state, { on: true, wishes: 2 });
  assert.equal(await q.tick(), undefined);
  q.state.wishes = 3;
  assert.equal(await q.tick(10), undefined);
  assert.equal(q.state.counts, 1);
  // Unless something changed that is worth a new count.
  q.queue.forget(q.g.projectId);
  assert.equal(await q.tick(), "working");
  assert.deepEqual(q.last().wants, ["one"]);
  assert.equal(q.started(), 1);
  await q.tick(61);
  assert.equal(q.started(), 1);
});

test("A count that failed is asked again at the next check", async (t) => {
  const q = await queued(t);
  q.state.silent = true;
  assert.equal(await q.tick(), undefined);
  q.state.silent = false;
  assert.equal(await q.tick(1), "working");
});

test("The last points of the service are for other work", async (t) => {
  const q = await queued(t);
  const { limits } = q.g.services;
  const { level } = limits;
  limits.level = () => "reserve";
  t.after(() => void (limits.level = level));
  assert.equal(await q.tick(), undefined);
  assert.equal(q.state.counts, 0);
  limits.level = level;
  assert.equal(await q.tick(), "working");
});

test("It waits for the switch, a place, the account and its own reason, one after the other", async (t) => {
  const q = await queued(t);
  const { g } = q;
  await g.post("plans", { type: "pause", paused: true });
  // Nothing is read for one that waits.
  let reads = 0;
  q.state.reading = () => void reads++;
  const held = () => {
    const { state } = q.last();
    return state.kind === "waiting" ? state.queue : undefined;
  };
  assert.equal(await q.tick(), "waiting");
  assert.equal(held()?.by, "switch");
  const since = held()?.since;
  await g.post("plans", { type: "pause", paused: false });
  // A reviewer of a workflow has the only place.
  const first = await g.launch();
  g.write(first);
  g.openPull(first);
  await g.observe();
  await g.limit({ type: "mac", running: 1 });
  assert.equal(await q.tick(1), "waiting");
  assert.equal(held()?.by, "mac");
  assert.equal(held()?.since, since);
  await g.limit({ type: "mac", running: "none" });
  const pause = (paused: boolean) =>
    g.post("projects/pause", { projectId: g.projectId, role: "code", paused });
  await pause(true);
  assert.equal(await q.tick(1), "waiting");
  assert.match(q.note() ?? "", /paused/);
  await pause(false);
  const resetsAt = new Date(Date.now() + 60 * minute).toISOString();
  g.state.quotas.paseo = [
    {
      ...{ provider: "codex", account: "codex", at: now() },
      windows: [{ kind: "session", used: 95, resetsAt }],
    },
  ];
  await g.observe();
  assert.equal(await q.tick(1), "waiting");
  assert.equal(held()?.account?.account, "codex");
  g.state.quotas.paseo = [];
  q.state.holds = "Decide first.";
  assert.equal(await q.tick(61), "waiting");
  assert.equal(q.note(), "Decide first.");
  q.state.holds = undefined;
  assert.equal(reads, 0);
  assert.equal(await q.tick(1), "working");
  assert.equal(reads, 1);
});

test("One that is turned off during its start never starts, and one without a bot stops", async (t) => {
  const q = await queued(t);
  const before = q.started();
  let reads = 0;
  q.state.counting = () => void (q.state.on = false);
  q.state.reading = () => void reads++;
  assert.equal(await q.tick(), undefined);
  assert.equal(reads, 0);
  Object.assign(q.state, { on: true, counting: undefined });
  q.queue.forget(q.g.projectId);
  q.state.reading = () => void (q.state.on = false);
  assert.equal(await q.tick(), undefined);
  assert.equal(q.started(), before);
  Object.assign(q.state, { on: true, reading: undefined });
  q.queue.forget(q.g.projectId);
  const bot = learnerOf(q.ducky.bots.list(), q.g.root)!;
  await q.g.post("bots", { type: "delete", id: bot.id });
  assert.equal(await q.tick(), "stopped");
  const { state } = q.last();
  assert.equal(state.kind === "stopped" && state.reason, "Nobody can wish.");
});

test("One of a click that was cut off stops, and does not start later", async (t) => {
  const q = await queued(t);
  q.state.wishes = 0;
  q.store.add({
    ...{ id: crypto.randomUUID(), projectId: q.g.projectId, wants: [] },
    ...{ createdAt: now(), state: { kind: "waiting" } },
  });
  assert.equal(await q.tick(), "stopped");
  assert.equal(q.started(), 0);
});
