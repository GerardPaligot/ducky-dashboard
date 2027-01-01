import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createSignals, type Seen, type Work } from "./signals.ts";
import { automatic, world } from "./workflows.fixture.ts";

type Row = { work?: Work; computer?: string; projectId: string };

const work = (id: string, kind: Work["kind"] = "workflow"): Work => ({
  kind,
  id,
});

const ended = (id: string, state: Seen["state"] = "ended"): Seen => ({
  ...{ type: "seen", agentId: id + "-agent", launchId: id, work: work(id) },
  ...{ state, at: "2026-01-01T12:00:00.000Z" },
});

// Engines that only record what they are asked to check, and a queue in memory.
function signalled(t: TestContext) {
  const state = {
    checked: [] as string[],
    // What a check does before it ends.
    during: undefined as ((id: string) => Promise<void>) | undefined,
    queue: [] as Row[],
    // How many more agents can start.
    places: Infinity,
    paused: false,
    events: [] as string[],
  };
  const engine = (kind: Work["kind"]) => ({
    async check(id: string) {
      state.checked.push(kind + " " + id);
      await state.during?.(id);
      // A check of a row that waits starts it, so it leaves the queue.
      const row = state.queue.findIndex((r) => r.work?.id === id);
      if (row >= 0) {
        state.queue.splice(row, 1);
        state.places--;
      }
      return {
        agents: [{ id: id + "-agent", status: "done" }],
      };
    },
  });
  const signals = createSignals({
    workflowEngine: engine("workflow"),
    approvalEngine: engine("design"),
    planner: engine("plan"),
    records: { projectOf: () => "app" },
    projects: { list: () => [] },
    changed() {},
    listedFor: async () => ({ agents: [] }),
    plans: { paused: () => state.paused },
    slots: {
      queued: () => [...state.queue],
      hasPlace: () => state.places > 0,
    },
  } as never);
  t.after(() => signals.close());
  signals.listen((event) =>
    state.events.push(
      event.type +
        " " +
        event.work.id +
        (event.type === "checked"
          ? " " + event.agents.map((a) => a.status).join()
          : " " + event.state),
    ),
  );
  const row = (id: string, kind: Work["kind"] = "workflow"): Row => ({
    work: work(id, kind),
    projectId: "app",
  });
  return { signals, state, row };
}

test("Several requests in the same moment give one check", async (t) => {
  const { signals, state } = signalled(t);
  signals.ask(work("a"));
  signals.ask(work("a"));
  signals.saw(ended("a"));
  await signals.settled();
  assert.deepEqual(state.checked, ["workflow a"]);
});

test("What comes during a check gives one more, however often it comes", async (t) => {
  const { signals, state } = signalled(t);
  state.during = async () => {
    state.during = undefined;
    signals.ask(work("a"));
    signals.ask(work("a"));
  };
  signals.ask(work("a"));
  await signals.settled();
  assert.deepEqual(state.checked, ["workflow a", "workflow a"]);
});

test("A check that fails is left to the check of each minute, and the next one still runs", async (t) => {
  const { signals, state } = signalled(t);
  const write = t.mock.method(process.stderr, "write", () => true);
  state.during = async () => {
    throw Error("private");
  };
  signals.ask(work("a"));
  await signals.settled();
  state.during = undefined;
  signals.ask(work("a"));
  await signals.settled();
  assert.equal(state.checked.length, 2);
  assert.doesNotMatch(String(write.mock.calls[0].arguments[0]), /private/);
});

test("The end and what the check found about the agent are told", async (t) => {
  const { signals, state } = signalled(t);
  signals.saw(ended("a", "failed"));
  await signals.settled();
  assert.deepEqual(state.events, ["seen a failed", "checked a done"]);
});

test("The end of a bot starts what waits, in the order of the queue, for each kind of work", async (t) => {
  const { signals, state, row } = signalled(t);
  state.queue = [row("b", "plan"), row("c", "design"), row("d")];
  signals.saw(ended("a"));
  await signals.settled();
  assert.deepEqual(state.checked, [
    "workflow a",
    "plan b",
    "design c",
    "workflow d",
  ]);
});

test("Two ends at once start two rows that wait, the first one first", async (t) => {
  const { signals, state, row } = signalled(t);
  state.queue = [row("c"), row("d"), row("e")];
  state.places = 2;
  signals.saw(ended("a"));
  signals.saw(ended("b"));
  await signals.settled();
  assert.deepEqual(state.checked, [
    "workflow a",
    "workflow b",
    "workflow c",
    "workflow d",
  ]);
});

test("A row that its account or its tool holds back does not stop the next one", async (t) => {
  const { signals, state, row } = signalled(t);
  state.queue = [row("held"), row("free")];
  state.places = 1;
  // The check of the first one starts nothing, so it keeps its row and takes no place.
  state.during = async (id) => {
    if (id === "held") state.queue[0] = { projectId: "app" };
  };
  signals.saw(ended("a"));
  await signals.settled();
  assert.deepEqual(state.checked.slice(1), ["workflow held", "workflow free"]);
});

test("Only rows on the computer or in the project of the end are checked", async (t) => {
  const { signals, state, row } = signalled(t);
  state.queue = [
    { ...row("away"), projectId: "other", computer: "far" },
    row("near"),
  ];
  signals.saw(ended("a"));
  await signals.settled();
  assert.deepEqual(state.checked, ["workflow a", "workflow near"]);
});

test("An end that comes during a walk is walked too", async (t) => {
  const { signals, state, row } = signalled(t);
  state.queue = [row("c"), row("d")];
  state.places = 1;
  state.during = async (id) => {
    if (id !== "c") return;
    state.places = 2;
    signals.saw(ended("b"));
  };
  signals.saw(ended("a"));
  await signals.settled();
  assert.ok(state.checked.includes("workflow d"));
});

test("An end that comes as a walk finishes is walked too", async (t) => {
  const { signals, state, row } = signalled(t);
  // It waits for a place on the computer of the second bot only.
  state.queue = [
    { ...row("b"), projectId: "other", computer: "computer-1a2b3c4d" },
  ];
  signals.saw(ended("a"));
  signals.saw({ ...ended("a"), agentId: "computer-1a2b3c4d_a-agent" });
  await signals.settled();
  assert.deepEqual(state.checked, ["workflow a", "workflow b"]);
});

test("Without a place, while all is paused or for a bot that waits, nothing that waits is checked", async (t) => {
  const { signals, state, row } = signalled(t);
  state.queue = [row("b")];
  state.places = 0;
  signals.saw(ended("a"));
  await signals.settled();
  state.places = 1;
  state.paused = true;
  signals.saw(ended("a"));
  await signals.settled();
  state.paused = false;
  signals.saw(ended("a", "waits"));
  await signals.settled();
  assert.deepEqual(state.checked, Array(3).fill("workflow a"));
});

test("A time that is asked for later gives one check, at the earliest one", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const { signals, state } = signalled(t);
  signals.askAt(work("a"), 5000);
  signals.askAt(work("a"), 2000);
  signals.askAt(work("a"), 9000);
  t.mock.timers.tick(1999);
  await setImmediate();
  assert.equal(state.checked.length, 0);
  t.mock.timers.tick(10_000);
  await signals.settled();
  assert.equal(state.checked.length, 1);
});

test("The end of a bot starts the next one that waited for its place", async (t) => {
  const w = await world(t, automatic);
  await w.limit({ type: "mac", running: 1 });
  const plan = (after: string) =>
    w.plan(after, {
      ...w.approved({ taskId: w.addTask() }),
      workflow: undefined,
    });
  const [first, second, third] = [
    await plan("one"),
    await plan("two"),
    await plan("three"),
  ];
  const started = () =>
    [first, second, third].map((request) =>
      w.state.started.some((s) => s.requestId === request.requestId),
    );
  // One after the other, so that the queue has one order.
  for (const after of ["one", "two", "three"]) {
    w.end(after);
    await w.observe();
  }
  assert.deepEqual(started(), [true, false, false]);
  w.pass(3);
  await w.glances();
  w.end(w.agent(first.requestId));
  await w.glances();
  assert.deepEqual(started(), [true, true, false]);
});
