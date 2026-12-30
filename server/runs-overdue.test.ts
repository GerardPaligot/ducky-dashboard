import "../testing/setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { canResume, showRun } from "../shared/workflows-runs.ts";
import { play } from "./forever-explore.fixture.ts";
import { rules } from "./forever-search.fixture.ts";
import {
  begin,
  check,
  closeWorld,
  createEngine,
  now,
  openWorld,
  pass,
  runId,
  set,
  setAgent,
} from "./forever.fixture.ts";
import { type Kind } from "./forever-team.fixture.ts";
import { limitWait } from "./workflows-waits.ts";
import { type Facts } from "./workflows-types.ts";

before(openWorld);
after(closeWorld);

const state = () => now().run.state;
const reason = () => {
  const found = state();
  return found.kind === "stopped" ? found.reason : undefined;
};

const lateAgent = "Its agent did not end after 4 hours. Check it.";

// Ducky checks every ten minutes.
async function wait(hours: number, engine = createEngine()) {
  for (let i = 0; i < hours * 6; i++) {
    pass(10);
    await check(engine);
  }
}

const resume = async () => {
  assert.ok(canResume(showRun(now().run)));
  const { status } = await createEngine().handle({ type: "resume", id: runId });
  assert.equal(status, 200);
  await check();
};

const opened = ["the author writes the code", "opens the pull request"];

async function atFinal(kind: Omit<Kind, "name"> = {}) {
  begin({ name: "final", final: "you", ...kind });
  await play(rules, "the task, ends with nothing", ...opened, "CI passes");
  assert.equal(now().run.state.kind, "waiting");
}

async function atConflicts() {
  begin({ name: "conflicts", conflicts: "bot" });
  await play(rules, ...opened, "it has conflicts");
  assert.equal(now().agents.at(-1)!.status, "running");
}

for (const [name, start] of [
  ["final check", () => atFinal()],
  ["fix of conflicts", atConflicts],
] as const)
  test(`A ${name} whose agent never ends stops after 4 hours, and Resume gives 4 more`, async () => {
    await start();
    await wait(3.5);
    assert.equal(state().kind, "waiting");
    await wait(0.7);
    assert.equal(reason(), lateAgent);
    await resume();
    await wait(3.8);
    assert.equal(state().kind, "waiting");
    await wait(0.5);
    assert.equal(reason(), lateAgent);
  });

for (const [name, kind, words] of [
  ["final check", { final: "you" }, ["CI passes"]],
  ["fix of conflicts", { conflicts: "bot" }, ["it has conflicts"]],
] as const)
  test(`A ${name} that waits for a free place stops after 24 hours, and Resume gives 24 more`, async () => {
    begin({ name, ...kind });
    if ("final" in kind) await play(rules, "the task, ends with nothing");
    await play(rules, ...opened);
    set({ outage: "places" });
    await play(rules, ...words);
    const { length } = now().launches;
    await wait(5);
    assert.equal(state().kind, "waiting");
    await wait(18);
    assert.equal(state().kind, "waiting");
    await wait(1.5);
    assert.equal(
      reason(),
      "It waited 24 hours for a free place. Check the agents that run.",
    );
    await resume();
    await wait(23);
    assert.equal(state().kind, "waiting");
    // The agent that then starts has its whole time.
    assert.equal(now().launches.length, length);
    set({ outage: undefined });
    await wait(3.5);
    assert.equal(now().launches.length, length + 1);
    assert.equal(state().kind, "waiting");
    await wait(1);
    assert.equal(reason(), lateAgent);
  });

test("The switch of the planned starts has no limit, and the check has its whole time after it", async () => {
  begin({ name: "switch", final: "you" });
  await play(rules, "the task, ends with nothing", ...opened);
  set({ outage: "switch" });
  await play(rules, "CI passes");
  await wait(24 * 20);
  assert.equal(state().kind, "waiting");
  assert.equal(now().run.waits, undefined);
  set({ outage: undefined });
  await wait(3.8);
  assert.equal(state().kind, "waiting");
  await wait(0.5);
  assert.equal(reason(), lateAgent);
});

test("The time that an agent waits for a permission does not count", async () => {
  for (const start of [() => atFinal(), atConflicts]) {
    await start();
    const agent = now().agents.findLast((a) => a.status === "running")!;
    setAgent(agent.id, { status: "waiting" });
    await wait(24 * 20);
    assert.equal(state().kind, "waiting");
    // The owner gives it in the tool, and then the tool does not answer for a moment.
    setAgent(agent.id, { status: "running" });
    await wait(0.2);
    set({ outage: "tool" });
    await wait(0.2);
    set({ outage: undefined });
    await wait(3);
    assert.equal(state().kind, "waiting");
    await wait(1.2);
    assert.equal(reason(), lateAgent);
  }
});

test("A tool that does not answer just after a long wait for the owner stops nothing", async () => {
  await atFinal();
  const agent = now().agents.findLast((a) => a.status === "running")!;
  setAgent(agent.id, { status: "waiting" });
  await wait(24 * 20);
  set({ outage: "tool" });
  await wait(1);
  assert.equal(state().kind, "waiting");
});

test("A step that waits for the owner has no limit", async () => {
  begin({ name: "draft", final: "you" });
  await play(rules, "the task, ends with nothing", ...opened);
  set({ pull: { ...now().pull!, draft: true, ci: "passed" } });
  await wait(24 * 20);
  const found = state();
  assert.ok(found.kind === "waiting" && found.you);
  set({ pull: { ...now().pull!, draft: false } });
  await wait(3);
  assert.equal(state().kind, "waiting");
});

test("An account that is almost used, a missing tool and a project that is not there have no limit", async () => {
  await atFinal();
  const { run } = now();
  const account = { orchestrator: "paseo", account: "codex" } as const;
  const tool = { orchestrator: "paseo", provider: "codex" } as const;
  const since = "2020-01-01T00:00:00.000Z";
  const facts = { now: now().now } as Facts;
  const limit = (more: object) =>
    limitWait(
      { ...run, waits: { for: "agent", since } },
      { kind: "waiting", step: "final", ...more },
      ...([facts, () => [], { ended: true, merges: false }] as const),
    );
  assert.equal(limit({}).next.kind, "stopped");
  for (const more of [
    { queue: { since, account } },
    { queue: { since, tool } },
    { project: "missing" },
    { you: true },
  ]) {
    const { next, waits } = limit(more);
    assert.equal(next.kind, "waiting");
    // Its time begins again after that.
    assert.equal(waits, undefined);
  }
});

test("CI keeps its day, and what comes after it has its whole time", async () => {
  begin({ name: "ci", final: "you" });
  await play(rules, "the task, ends with nothing", ...opened);
  await wait(23);
  assert.equal(state().kind, "waiting");
  await play(rules, "CI passes");
  await wait(3);
  assert.equal(state().kind, "waiting");
  begin({ name: "ci", final: "you" });
  await play(rules, "the task, ends with nothing", ...opened);
  await wait(25);
  assert.equal(reason(), "CI did not end after a day.");
});

test("A code service that does not answer has a day, and does not give an agent more time", async () => {
  begin({ name: "outage", final: "you" });
  await play(rules, "the task, ends with nothing", ...opened);
  set({ outage: "code" });
  await wait(20);
  assert.equal(state().kind, "waiting");
  await wait(5);
  assert.equal(
    reason(),
    "Ducky cannot check GitHub. 24 hours have passed. Check the connection.",
  );

  await atFinal();
  for (let i = 0; i < 9; i++) {
    set({ outage: "code" });
    await wait(0.2);
    set({ outage: undefined });
    await wait(0.3);
  }
  assert.equal(reason(), lateAgent);
});

test("Resume after the 14 days of the first steps gives 14 more", async () => {
  begin({ name: "first" });
  await check();
  pass(15 * 24 * 60);
  await check();
  assert.equal(reason(), "14 days have passed.");
  await resume();
  pass(13 * 24 * 60);
  await check();
  assert.equal(state().kind, "waiting");
  pass(2 * 24 * 60);
  await check();
  assert.equal(reason(), "14 days have passed.");
});

test("The first steps keep their 14 days", async () => {
  begin({ name: "first", reviewers: 1, fix: "author" });
  await play(rules, ...opened);
  await wait(30);
  assert.equal(state().kind, "waiting");
});

test("A permission does not count for an agent that Ducky started again either", async () => {
  begin({ name: "again", final: "lead" });
  await play(
    rules,
    ...["the task, ends with nothing", ...opened, "CI fails"],
    ...["the final check sends the CI back", "got the work back ends with"],
    "got the work back waits for a permission",
  );
  await wait(24 * 20);
  assert.equal(state().kind, "waiting");
});

// The author waited for a permission when it left its tool, so nobody can answer it.
for (const [name, kind, words] of [
  ["final check", { final: "you" }, ["CI passes"]],
  ["fix of conflicts", { conflicts: "bot" }, ["it has conflicts"]],
] as const)
  test(`An agent that left its tool does not give a ${name} more time`, async () => {
    begin({ name, ...kind });
    if ("final" in kind) await play(rules, "the task, ends with nothing");
    await play(rules, ...opened, ...words);
    const author = "agent-" + runId;
    setAgent(author, { status: "waiting" });
    await wait(1);
    assert.ok(now().launches.some((l) => l.waitsForYou));
    set({ agents: now().agents.filter((a) => a.id !== author) });
    await wait(4.5);
    assert.equal(reason(), lateAgent);
  });

test("A question about the reviewers that is over gives a reviewer no more time", async () => {
  begin({ name: "chooses", reviewers: 2, fix: "author", chooses: true });
  await play(
    rules,
    ...[...opened, "reading the task, ends with nothing"],
    ...["leaves a reviewer out", "starts the skipped reviewer 1"],
    ...["the reviewer finds a bug", "findings fixes the findings"],
    // It lasts longer than the question, so the other reviewer starts too.
    ...["Start planned agents is off", "choosing the reviewers, waits for"],
  );
  assert.ok(now().run.choices!.at(-1)!.failed);
  const waits = now().agents.filter((a) => a.status === "waiting");
  assert.deepEqual(
    waits.map((a) => a.talk),
    [true],
  );
  await wait(3);
  assert.equal(reason(), undefined);
  await wait(2);
  assert.equal(reason(), lateAgent);
});
