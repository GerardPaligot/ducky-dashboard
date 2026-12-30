import "../testing/setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { play } from "./forever-explore.fixture.ts";
import { rules } from "./forever-plans-events.fixture.ts";
import {
  begin,
  check,
  now,
  planOf,
  set,
  type PlanKind,
} from "./forever-plans.fixture.ts";
import { closeWorld, openWorld, pass, setAgent } from "./forever.fixture.ts";

before(openWorld);
after(closeWorld);

const days = 24;

// Ducky checks every ten minutes, or every hour of a long wait.
async function wait(hours: number) {
  const step = hours > 2 * days ? 60 : 10;
  for (let minutes = 0; minutes < hours * 60; minutes += step) {
    pass(step);
    await check();
  }
}

const state = (n = 0) => planOf().steps[n].state;
const reason = (n = 0) => {
  const found = state(n);
  return found.kind === "held" ? found.reason : undefined;
};

const start = (...steps: PlanKind["steps"]) => begin({ name: "a plan", steps });

const late = "Its agent did not end after 4 hours. Check it.";
const unseen = "Ducky could not check it for 4 hours. Check its agent.";

test("A step whose agent never ends needs the owner after 4 hours, and goes on once it ends", async () => {
  start({ use: "alone" }, { use: "alone", after: [[1, "finished"]] });
  await play(rules);
  await wait(3.5);
  assert.equal(state().kind, "working");
  await wait(0.7);
  assert.equal(reason(), late);
  await play(rules, "step 1 ends");
  assert.equal(state().kind, "done");
  assert.equal(state(1).kind, "working");
});

test("The time that the agent of a step waits for a permission does not count", async () => {
  start({ use: "alone" });
  await play(rules, "waits for a permission");
  await wait(20 * days);
  assert.equal(state().kind, "working");
  await play(rules, "gets the answer of the owner in the tool");
  await wait(3.5);
  assert.equal(state().kind, "working");
  await wait(0.7);
  assert.equal(reason(), late);
});

for (const use of ["alone", "design"] as const)
  test(`A step that Ducky cannot check needs the owner after 4 hours: ${use}`, async () => {
    start({ use });
    await play(rules, ...(use === "alone" ? ["waits for a permission"] : []));
    // The owner has to act for a long time, and then the tool does not answer for a moment.
    if (use === "alone") await wait(20 * days);
    set({ outage: "tool" });
    await wait(3.5);
    assert.equal(state().kind, "working");
    await wait(0.8);
    assert.equal(reason(), unseen);
    await wait(12);
    assert.equal(reason(), unseen);
    set({ outage: undefined });
    await wait(0.3);
    assert.equal(state().kind, "working");
  });

test("A project that was away for 20 days gives its step the whole time again", async () => {
  start({ use: "flow" });
  await play(rules);
  set({ gone: now().now });
  await wait(20 * days);
  set({ gone: undefined });
  await wait(0.3);
  assert.equal(state().kind, "working");
});

test("An agent that goes on because the owner writes to it in its tool has its whole time", async () => {
  start({ use: "alone" });
  await play(rules, "nobody can tell how");
  await wait(20 * days);
  assert.equal(state().kind, "held");
  setAgent(now().agents[0].id, { status: "running", completed: false });
  await wait(3.5);
  assert.equal(state().kind, "working");
  await wait(0.7);
  assert.equal(reason(), late);
});
