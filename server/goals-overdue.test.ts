import "../testing/setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { completionState } from "../shared/completions.ts";
import { play } from "./forever-explore.fixture.ts";
import * as results from "./forever-results.fixture.ts";
import {
  closeWorld,
  openWorld,
  pass,
  runId,
  set,
  setAgent,
} from "./forever.fixture.ts";

before(openWorld);
after(closeWorld);

const { rules } = results;

// Ducky checks every ten minutes.
async function wait(hours: number) {
  for (let i = 0; i < hours * 6; i++) {
    pass(10);
    await results.check();
  }
}

const state = () => completionState(results.result()).kind;
const stopped = () => {
  const { state } = results.now().run!;
  return state.kind === "stopped" ? state.reason : undefined;
};

async function corrected(given: boolean) {
  results.begin({ name: "goal", writes: true, goal: true });
  await play(rules, "corrects the goal");
  if (given) await play(rules, "the agent ends with nothing");
  assert.equal(state(), "sent");
  const got = results.now().launches.filter((l) => l.existingAgentId);
  assert.equal(got.length, given ? 1 : 0);
}

// The workflow says it, and no result offers to complete the task.
function assertStopped(reason: RegExp) {
  assert.equal(state(), "over");
  assert.match(stopped()!, reason);
}

for (const [name, given, reason] of [
  ["waits for its turn", false, /did not get your correction.*14 days/],
  ["reached the bot", true, /did not end 14 days after your correction/],
] as const)
  test(`After a correction that ${name}, the bot has the 14 days of its first step`, async () => {
    await corrected(given);
    await wait(13 * 24);
    assert.deepEqual([state(), stopped()], ["sent", undefined]);
    await wait(2 * 24);
    assertStopped(reason);
    const { status } = await results
      .createEngine()
      .handle({ type: "resume", id: runId });
    assert.equal(status, 200);
    await wait(1);
    assert.equal(stopped(), undefined);
  });

test("A tool that does not answer keeps a correction for these 14 days too", async () => {
  await corrected(false);
  set({ outage: "tool" });
  await wait(5);
  assert.deepEqual([state(), stopped()], ["sent", undefined]);
  await wait(15 * 24);
  assertStopped(/did not get your correction/);
});

test("A correction without a free place stops the workflow after 24 hours", async () => {
  await corrected(false);
  set({ outage: "places" });
  setAgent("agent-" + runId, { status: "done", completed: true });
  await wait(23);
  assert.deepEqual([state(), stopped()], ["sent", undefined]);
  await wait(2);
  assertStopped(/did not get your correction.*24 hours for a free place/);
});

test("A bot that waits for the owner in its tool keeps its correction", async () => {
  await corrected(true);
  setAgent("agent-" + runId, { status: "waiting" });
  await wait(20 * 24);
  assert.equal(state(), "sent");
});
