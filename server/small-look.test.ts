import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { type Glance } from "./orchestrators/glance.ts";
import { createSmallLook, lookAtMost, lookEvery } from "./small-look.ts";
import { type Seen, type Work } from "./signals.ts";

type Tool = "paseo" | "orca";

// One workflow that waits, with one launch for each tool, and no other record.
function looked(t: TestContext, tools: Tool[] = ["paseo"]) {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: Date.parse("2026-01-01T12:00:00Z"),
  });
  const at = () => new Date().toISOString();
  const launches = tools.map((tool) => ({
    ...{ requestId: tool, agentId: tool + "-agent", orchestrator: tool },
    ...({ workflow: "run", createdAt: at() } as { previousUpdate?: string }),
  }));
  const state = {
    agents: new Map<Tool, Glance[]>(
      tools.map((tool) => [
        tool,
        [{ id: tool + "-agent", state: "working", updatedAt: at() }],
      ]),
    ),
    asked: { paseo: 0, orca: 0 },
    // What a tool does before it answers.
    before: {} as Partial<Record<Tool, () => Promise<void>>>,
    seen: [] as Seen[],
    later: [] as [Work, number][],
    waiting: true,
    computers: [] as { id: string }[],
  };
  const none = { list: () => [], latest: () => [], open: () => [] };
  const ducky = {
    ...{ completions: none, plans: none, roadmaps: none, splits: none },
    designs: { ...none, get: () => undefined },
    ownBots: { starts: none, questions: none },
    projects: {
      list: () => [],
      assignment: () => undefined,
      publication: () => undefined,
      launchesOfRun: () => launches,
    },
    workflows: {
      runs: () => [
        { id: "run", next: {}, state: state.waiting && { kind: "waiting" } },
      ],
    },
    workflowEngine: { goingOn: () => [] },
    services: {
      computers: { on: () => state.computers },
      orchestrators: tools.map((id) => ({
        id,
        async glance() {
          state.asked[id]++;
          await state.before[id]?.();
          return state.agents.get(id)!;
        },
      })),
    },
    signals: {
      saw: (seen: Seen) => void state.seen.push(seen),
      askAt: (work: Work, time: number) => void state.later.push([work, time]),
      due() {},
    },
  };
  const look = createSmallLook(ducky as never);
  t.after(() => look.close());
  const set = (tool: Tool, change: Partial<Glance>) => {
    const [agent] = state.agents.get(tool)!;
    state.agents.set(tool, [{ ...agent, updatedAt: at(), ...change }]);
  };
  // The time passes, and each answer that can come does.
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 1000) {
      t.mock.timers.tick(Math.min(1000, left));
      await setImmediate();
    }
  };
  const states = () => state.seen.map((s) => s.state);
  return { look, state, launches, set, pass, states };
}

test("An end between two looks is told once, and no bot at work stops the looks", async (t) => {
  const { look, state, set, pass, states } = looked(t);
  look.start();
  await pass(lookEvery);
  set("paseo", { state: "rests" });
  await pass(lookEvery);
  assert.deepEqual(states(), ["ended"]);
  const asked = state.asked.paseo;
  await pass(10 * lookEvery);
  assert.equal(state.asked.paseo, asked);
  await look.look();
  assert.deepEqual(states(), ["ended"]);
});

test("An end, a new start and a new end are two ends", async (t) => {
  const { look, set, states } = looked(t);
  set("paseo", { state: "rests" });
  await look.look();
  // The owner started it again, which the check of each minute saw.
  look.wake({ agents: [{ id: "paseo-agent", status: "running" }] } as never);
  t.mock.timers.tick(1000);
  set("paseo", { state: "rests" });
  await look.look();
  assert.deepEqual(states(), ["ended", "ended"]);
});

test("A bot that fails or waits for an answer gives a signal", async (t) => {
  for (const found of ["failed", "waits"] as const) {
    const { look, set, states } = looked(t);
    set("paseo", { state: found });
    await look.look();
    assert.deepEqual(states(), [found]);
    t.mock.timers.reset();
  }
});

test("A hidden agent, an error and a computer that is off give no signal", async (t) => {
  const { look, state, set, states, launches } = looked(t);
  await look.look();
  state.agents.set("paseo", []);
  await look.look();
  state.before.paseo = () => Promise.reject(Error("private"));
  await look.look();
  assert.deepEqual(states(), []);
  // It comes back, and it ended meanwhile.
  delete state.before.paseo;
  state.agents.set("paseo", [
    { id: "paseo-agent", state: "working", updatedAt: "x" },
  ]);
  set("paseo", { state: "rests" });
  await look.look();
  assert.deepEqual(states(), ["ended"]);
  launches[0].agentId = "pc_00000000:agent";
  const asked = state.asked.paseo;
  await look.look();
  assert.equal(state.asked.paseo, asked);
});

test("A tool that fails or is slow gets fewer looks, and holds back no other", async (t) => {
  const { look, state, pass } = looked(t, ["paseo", "orca"]);
  state.before.paseo = () => Promise.reject(Error("private"));
  look.start();
  await pass(10 * lookAtMost);
  assert.ok(state.asked.paseo <= 14, String(state.asked.paseo));
  assert.ok(state.asked.orca >= (10 * lookAtMost) / lookEvery - 2);
  const before = state.asked.paseo;
  delete state.before.paseo;
  await pass(2 * lookAtMost);
  // One quick answer brings back the usual pause.
  assert.ok(state.asked.paseo - before >= lookAtMost / lookEvery);
});

test("A slow answer doubles the pause", async (t) => {
  const { look, state, pass } = looked(t);
  look.start();
  state.before.paseo = async () => t.mock.timers.setTime(Date.now() + 3000);
  await look.look();
  delete state.before.paseo;
  await pass(lookEvery);
  assert.equal(state.asked.paseo, 1);
  await pass(lookEvery);
  assert.equal(state.asked.paseo, 2);
});

test("Two looks at the same tool never run at once", async (t) => {
  const { look, state, pass } = looked(t);
  let answer = () => {};
  state.before.paseo = () => new Promise<void>((done) => (answer = done));
  look.start();
  await pass(5 * lookEvery);
  void look.look();
  assert.equal(state.asked.paseo, 1);
  answer();
  await pass(lookAtMost);
  assert.equal(state.asked.paseo, 2);
});

test("After a restart, each launch counts as at work until the first look", async (t) => {
  const { look, state, set, states } = looked(t);
  set("paseo", { state: "rests" });
  await look.look();
  assert.equal(state.asked.paseo, 1);
  assert.deepEqual(states(), ["ended"]);
});

test("A workflow that does not wait is not looked at", async (t) => {
  const { look, state, pass } = looked(t);
  state.waiting = false;
  look.start();
  await look.look();
  await pass(10 * lookEvery);
  assert.equal(state.asked.paseo, 0);
});

test("A message that was not read yet is no end, and a young one is asked again", async (t) => {
  const { look, state, launches, set, states } = looked(t);
  set("paseo", { state: "rests" });
  launches[0].previousUpdate = state.agents.get("paseo")![0].updatedAt;
  await look.look();
  assert.deepEqual(states(), []);
  t.mock.timers.tick(1000);
  set("paseo", { state: "rests" });
  await look.look();
  assert.deepEqual(states(), ["ended"]);
  const created = Date.parse("2026-01-01T12:00:00Z");
  assert.ok(state.later.some(([, time]) => time === created + 60_000));
});
