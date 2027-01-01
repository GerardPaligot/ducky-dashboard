import "../testing/setup.ts";
// A task without a pull request, followed by the small look only: no check of each minute runs
// unless a test calls it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  complete,
  finished,
  investigating,
  judges,
  type Ends,
} from "./completions.fixture.ts";

const back = { answer: "back", reason: "The second criterion has no answer." };

// The bot works for some minutes, and the look sees it.
async function works(e: Ends) {
  e.pass(3);
  await e.glances();
}

// The agent gives its answer, its turn ends, and the look sees it.
async function answers(e: Ends, body: object = finished) {
  await works(e);
  await e.ends(body);
  await e.glances();
}

test("The end of a bot starts the check of its result at the next look", async (t) => {
  const e = await investigating(t);
  await answers(e);
  assert.equal(judges(e).length, 1);
});

test("The end of the first turn of the conversation sends it the check at once", async (t) => {
  const e = await investigating(t);
  await works(e);
  assert.equal(e.state.talks.length, 0);
  // The only agent that starts from here is the conversation. A real one is at work on its
  // first turn.
  const { agents } = e.state;
  const add = agents.push.bind(agents);
  agents.push = (...added) =>
    add(...added.map((a) => ({ ...a, status: "running" as const })));
  await e.ends(finished);
  await e.glances();
  // The conversation of the Chief of Staff starts for this check, and takes a while.
  const talk = e.agent(e.state.talks.at(-1)!.requestId);
  const { glance } = e.state.calls;
  await e.glances();
  assert.ok(e.state.calls.glance > glance, "the conversation is not looked at");
  assert.equal(judges(e).length, 0);
  e.end(talk);
  await e.glances();
  assert.equal(judges(e).length, 1);
});

test("A bot that writes no code has its check started while its turn goes on", async (t) => {
  const e = await investigating(t);
  // A first check, so that the conversation of the Chief of Staff is at rest.
  await answers(e);
  e.pass(3);
  await e.glances();
  await e.judge(back);
  await e.glances();
  await works(e);
  assert.equal((await e.say(finished)).status, 200);
  await e.glances();
  assert.equal(judges(e).length, 2);
  // The end of its turn starts nothing more.
  e.end(e.author);
  await e.glances();
  await e.observe();
  assert.equal(judges(e).length, 2);
});

test("A bot that writes code has nothing started before its turn is over", async (t) => {
  const e = await investigating(t, { request: { profile: "auto" } });
  await works(e);
  assert.equal((await e.say(finished)).status, 200);
  await e.glances();
  assert.equal(judges(e).length, 0);
  e.end(e.author);
  await e.glances();
  await e.glances();
  assert.equal(judges(e).length, 1);
});

test("A check that gave no answer is followed by a second one after its two minutes", async (t) => {
  const e = await investigating(t);
  await answers(e);
  e.pass(3);
  await e.glances();
  e.end(e.agent(judges(e)[0].requestId));
  await e.glances();
  assert.equal(judges(e).length, 1);
  e.pass(3);
  await e.glances();
  assert.equal(judges(e).length, 2);
});

test("What is missing goes back to the agent as soon as it is at rest", async (t) => {
  const e = await investigating(t);
  await answers(e);
  e.pass(3);
  await e.glances();
  await e.judge(back);
  await e.glances();
  assert.equal(e.state.sent.length, 1);
});

test("What is missing waits while the agent works", async (t) => {
  const e = await investigating(t);
  await answers(e);
  e.set(e.author, { status: "running" });
  await e.glances();
  await e.judge(back);
  await e.glances();
  assert.equal(e.state.sent.length, 0);
  e.pass(3);
  e.end(e.author);
  await e.glances();
  await e.observe();
  assert.equal(e.state.sent.length, 1);
});

test("A signal closes no task, which only the check of each minute does", async (t) => {
  const e = await investigating(t);
  await answers(e);
  e.pass(3);
  await e.glances();
  await e.judge(complete);
  await e.glances();
  assert.deepEqual(e.hub.writes, []);
  await e.observe();
  assert.equal(e.hub.writes.length, 2);
});

test("A look and the check of each minute at the same moment start one check", async (t) => {
  const e = await investigating(t);
  await works(e);
  await e.ends(finished);
  await Promise.all([e.glances(), e.observe()]);
  await e.glances();
  assert.equal(judges(e).length, 1);
});
