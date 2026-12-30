import "../testing/setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { completionState } from "../shared/completions.ts";
import * as designs from "./forever-designs.fixture.ts";
import { rules } from "./forever-designs-events.fixture.ts";
import { play } from "./forever-explore.fixture.ts";
import * as results from "./forever-results.fixture.ts";
import {
  closeWorld,
  now,
  openWorld,
  pass,
  set,
  setAgent,
} from "./forever.fixture.ts";

before(openWorld);
after(closeWorld);

const days = 24;

// Ducky checks every ten minutes, or every hour of a long wait.
async function waitWith(check: () => Promise<unknown>, hours: number) {
  const step = hours > 2 * days ? 60 : 10;
  for (let minutes = 0; minutes < hours * 60; minutes += step) {
    pass(step);
    await check();
  }
}

const view = () => designs.now().view!;
const reason = () => {
  const { state } = view();
  return state.kind === "missing" ? state.reason : undefined;
};
const lastAgent = () => now().agents.at(-1)!;
// With one engine, as Ducky has it.
function ofDesign(kind: Omit<designs.DesignKind, "name"> = {}) {
  designs.begin({ name: "a design", ...kind });
  const engines = designs.createEngines();
  return (hours: number) => waitWith(() => designs.check(engines), hours);
}

const lateDesigner =
  "The designer did not end after 4 hours. Check it, or stop here.";

test("An Architect that never ends needs the owner after 4 hours, and goes on once it ends", async () => {
  const wait = ofDesign();
  await play(rules);
  await wait(3.5);
  assert.equal(view().state.kind, "working");
  await wait(0.7);
  assert.equal(reason(), lateDesigner);
  assert.equal(designs.waitsForOwner(), true);
  await play(rules, "the Architect writes");
  assert.equal(view().state.kind, "review");
});

test("The time that an Architect waits for a permission does not count, and its work after it does", async () => {
  const wait = ofDesign();
  await play(rules, "the Architect waits for a permission");
  await wait(20 * days);
  assert.equal(view().state.kind, "working");
  await play(rules, "the owner answers the Architect in the tool");
  await wait(3.5);
  assert.equal(view().state.kind, "working");
  await wait(0.7);
  assert.equal(reason(), lateDesigner);
});

test("A tool that does not answer needs the owner after 4 hours, and no wait of the owner counts for it", async () => {
  const wait = ofDesign();
  await play(rules, "the Architect waits for a permission");
  await wait(20 * days);
  set({ outage: "tool" });
  await wait(0.2);
  assert.equal(view().state.kind, "working");
  await wait(3.5);
  assert.equal(view().state.kind, "working");
  await wait(0.7);
  assert.equal(
    reason(),
    "Ducky could not check this design for 4 hours. Check its tool.",
  );
  // It stays so, and ends with the first check that works.
  await wait(12);
  assert.equal(view().state.kind, "missing");
  set({ outage: undefined });
  await wait(0.3);
  assert.equal(view().state.kind, "working");
});

test("A second opinion that never ends says so after 4 hours", async () => {
  const wait = ofDesign({ opinion: true });
  await play(rules, "the Architect writes", "the owner asks for a second");
  assert.equal(view().opinion?.state?.kind, "working");
  await wait(3.5);
  assert.equal(view().opinion?.state?.kind, "working");
  await wait(0.7);
  const state = view().opinion?.state;
  assert.ok(state?.kind === "missing");
  assert.match(state.reason, /^The second opinion did not end after 4 hours\./);
});

const reading = ["the Architect writes", "reading the task, ends with nothing"];

test("A look of the Chief of Staff that never ends asks the owner after 4 hours", async () => {
  const wait = ofDesign({ lead: true });
  await play(rules, ...reading);
  await wait(3.5);
  assert.equal(designs.waitsForOwner(), false);
  await wait(0.7);
  assert.equal(designs.waitsForOwner(), true);
  assert.equal(
    designs.design().checks!.at(-1)!.asked,
    "The Chief of Staff gave no answer after 4 hours.",
  );
});

test("A look of the Chief of Staff that waits for a permission has no limit", async () => {
  const wait = ofDesign({ lead: true });
  await play(rules, ...reading);
  setAgent(lastAgent().id, { status: "waiting" });
  await wait(20 * days);
  assert.equal(designs.design().checks!.at(-1)!.asked, undefined);
});

test("A design that came back, and whose Architect never ends, needs the owner after 4 hours", async () => {
  const wait = ofDesign();
  await play(
    rules,
    ...["the Architect writes", "the owner approves"],
    "the design cannot work",
  );
  await wait(3.5);
  assert.equal(designs.waitsForOwner(), false);
  await wait(0.7);
  assert.equal(designs.waitsForOwner(), true);
  assert.equal(designs.design().returns!.at(-1)!.failed, lateDesigner);
});

test("A message about a design waits 24 hours for a free place, and not only 4", async () => {
  const wait = ofDesign({ lead: true });
  await play(rules, ...reading);
  set({ outage: "places" });
  await play(rules, "reading the design, asks for a change");
  const { length } = now().launches;
  await wait(5);
  assert.equal(designs.waitsForOwner(), false);
  await wait(18);
  assert.equal(designs.waitsForOwner(), false);
  await wait(1.5);
  assert.equal(designs.waitsForOwner(), true);
  assert.equal(
    designs.design().checks!.at(-1)!.asked,
    "It waited 24 hours for a free place.",
  );
  assert.equal(now().launches.length, length);
});

test("The switch of the planned starts has no limit for a design", async () => {
  const wait = ofDesign({ lead: true });
  await play(rules, ...reading);
  set({ outage: "switch" });
  await play(rules, "reading the design, asks for a change");
  await wait(20 * days);
  assert.equal(designs.waitsForOwner(), false);
  assert.equal(designs.design().hold?.since, undefined);
  // Then another wait has its whole time.
  set({ outage: "places" });
  await wait(20);
  assert.equal(designs.waitsForOwner(), false);
  set({ outage: undefined });
  const { length } = now().launches;
  await wait(0.3);
  assert.equal(now().launches.length, length + 1);
});

test("A design that nothing holds back keeps no hold", async () => {
  const wait = ofDesign();
  await play(rules, "the Architect writes");
  await wait(20 * days);
  assert.equal(designs.design().hold, undefined);
  assert.equal(view().state.kind, "review");
});

// The results of the tasks that need no pull request.
function ofResult(kind: Omit<results.ResultKind, "name"> = {}) {
  results.begin({ name: "a result", ...kind });
  const engine = results.createEngine();
  return (hours: number) => waitWith(() => results.check(engine), hours);
}

const result = () => completionState(results.result());
const given = [
  "the agent gives its result",
  "reading the task, ends with nothing",
];

test("A check of a result that never ends asks the owner after 4 hours", async () => {
  const wait = ofResult({ lead: true });
  await play(results.rules, ...given);
  await wait(3.5);
  assert.equal(result().kind, "checking");
  await wait(0.7);
  const state = result();
  assert.ok(state.kind === "asks");
  assert.equal(
    state.reason,
    "The Chief of Staff did not end after 4 hours. Read the result.",
  );
});

test("A check of a result that waits for a permission has no limit", async () => {
  const wait = ofResult({ lead: true });
  await play(results.rules, ...given);
  setAgent(lastAgent().id, { status: "waiting" });
  await wait(20 * days);
  assert.equal(result().kind, "checking");
  setAgent(lastAgent().id, { status: "running" });
  await wait(3.5);
  assert.equal(result().kind, "checking");
  await wait(0.7);
  assert.equal(result().kind, "asks");
});

test("A check of a result waits 24 hours for a free place, and not only 4", async () => {
  const wait = ofResult({ lead: true });
  await play(results.rules);
  set({ outage: "places" });
  await play(results.rules, "the agent gives its result");
  await wait(5);
  assert.equal(result().kind, "checking");
  await wait(18);
  assert.equal(result().kind, "checking");
  await wait(1.5);
  const state = result();
  assert.ok(state.kind === "asks");
  assert.equal(state.reason, "It waited 24 hours for a free place.");
});

test("An agent that never ends after the owner answered it in its tool needs them after 4 hours", async () => {
  const wait = ofResult();
  await play(results.rules, "the agent asks the owner");
  await wait(20 * days);
  assert.equal(result().kind, "question");
  await play(results.rules, "the owner writes to the agent in the tool");
  assert.equal(results.result().events.at(-1)?.kind, "answered");
  await wait(3.5);
  assert.equal(result().kind, "working");
  await wait(0.7);
  const state = result();
  assert.ok(state.kind === "silent");
  assert.match(state.reason, /did not end after 4 hours/);
  // Its result still counts.
  await play(results.rules, "the agent gives its result");
  assert.notEqual(result().kind, "silent");
});

test("An answer whose agent never ends needs the owner after 4 hours", async () => {
  const wait = ofResult();
  await play(
    results.rules,
    ...["the agent asks the owner", "the owner sends an answer"],
  );
  assert.equal(result().kind, "sent");
  await wait(3.5);
  assert.equal(result().kind, "sent");
  await wait(0.7);
  assert.equal(result().kind, "silent");
});

test("A result waits 4 hours for an agent without a workflow, but not while it waits for the owner", async () => {
  const wait = ofResult();
  await play(results.rules);
  const [own] = now().launches;
  const requestId = "00000000-0000-4000-8000-000000000999";
  const [agent] = now().agents;
  const other = { id: "agent-other", launchId: requestId, job: requestId };
  set({
    launches: [
      ...now().launches,
      { ...own, requestId, agentId: other.id, createdAt: own.createdAt },
    ],
    agents: [...now().agents, { ...agent, ...other, status: "waiting" }],
  });
  await play(results.rules, "the agent gives its result");
  await wait(20 * days);
  assert.equal(result().kind, "finished");
  setAgent(other.id, { status: "running" });
  await wait(3.5);
  assert.equal(result().kind, "finished");
  await wait(0.7);
  const state = result();
  assert.ok(state.kind === "asks");
  assert.equal(
    state.reason,
    "Another agent works on this task. 4 hours have passed.",
  );
});
