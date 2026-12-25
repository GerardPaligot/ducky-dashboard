import { test } from "node:test";
import assert from "node:assert/strict";
import { findCleared, launchStarts } from "./cleared.ts";
import { type Agent } from "./schema/agents.ts";
import { type Assignment } from "./schema/launch.ts";

const at = (minute: number) => new Date(minute * 60_000).toISOString();

const agent = (
  id: string,
  minute: number,
  more: Partial<Agent> = {},
): Agent => ({
  id,
  launchId: "launch-" + id,
  title: id,
  provider: "codex",
  orchestrator: "paseo",
  canStop: true,
  canOpen: false,
  updatedAt: at(minute),
  status: "done",
  unread: true,
  taskId: "42",
  ...more,
});

const launch = (
  agentId: string,
  minute: number,
  more: Partial<Assignment> = {},
): Assignment => ({
  requestId: "launch-" + agentId,
  projectId: "p",
  orchestrator: "paseo",
  provider: "codex",
  profile: "auto",
  taskId: "42",
  agentId,
  status: "started",
  createdAt: at(minute),
  ...more,
});

const cleared = (
  agents: Agent[],
  assignments: Assignment[],
  kept?: Record<string, string>,
) =>
  findCleared(
    { agents, assignments, kept, prs: [], tasks: [] },
    launchStarts(assignments, [{ id: "p", repository: "example/app" }]),
  ).map((c) => c.agentId);

test("Two compared agents stay until one result is kept", () => {
  const comparison = { id: "pair", commit: "a".repeat(40) };
  const agents = [agent("one", 5), agent("two", 20)];
  const pair = [
    launch("one", 0, { comparison }),
    launch("two", 10, { comparison }),
  ];
  const all = [...pair, launch("review", 30)];
  assert.deepEqual(cleared(agents, all), []);
  // A result kept from another comparison decides nothing here.
  assert.deepEqual(cleared(agents, all, { "42": "older" }), []);
  assert.deepEqual(cleared(agents, all, { "42": "two" }), ["one", "two"]);
  // Without its second agent, there is nothing to choose.
  assert.deepEqual(cleared(agents, [pair[0], all[2]]), ["one", "two"]);
});

test("A comparison ends when one of its agents is gone", () => {
  const comparison = { id: "pair", commit: "a".repeat(40) };
  const one = agent("one", 5);
  const review = launch("review", 30);
  const first = launch("one", 0, { comparison });
  const second = launch("two", 0, { comparison });
  assert.deepEqual(cleared([one], [first, second, review]), ["one"]);
  // A tool can take a moment to list an agent that it just started.
  const createdAt = new Date().toISOString();
  assert.deepEqual(cleared([one], [first, { ...second, createdAt }]), []);
});

test("Keeping a result of a later comparison ends the earlier one", () => {
  const pair = (id: string, minute: number, agents: string[]) =>
    agents.map((a) =>
      launch(a, minute, { comparison: { id, commit: "a".repeat(40) } }),
    );
  const all = [
    ...pair("old", 0, ["one", "two"]),
    ...pair("new", 10, ["three", "four"]),
    launch("review", 30),
  ];
  const agents = ["one", "two", "three", "four"].map((id) => agent(id, 20));
  assert.deepEqual(cleared(agents, all), []);
  // A launch that is not confirmed is no choice.
  const [lost] = pair("lost", 25, ["five"]);
  const unsure = { ...lost, agentId: undefined, status: "uncertain" as const };
  assert.deepEqual(cleared(agents, [unsure, ...all]), []);
  assert.deepEqual(cleared(agents, all, { "42": "two" }), ["one", "two"]);
  assert.equal(cleared(agents, all, { "42": "four" }).length, 4);
});

test("A planned agent clears nothing when it starts by itself", () => {
  const agents = [agent("old", 5)];
  const start = launch("new", 10);
  assert.deepEqual(cleared(agents, [{ ...start, planned: true }]), []);
  assert.deepEqual(cleared(agents, [start]), ["old"]);
});

test("The click counts, not the turn of a launch that waited", () => {
  const start = launch("new", 10, { askedAt: at(3) });
  const agents = [agent("before", 2), agent("during", 5)];
  assert.deepEqual(cleared(agents, [start]), ["before"]);
});

test("Only an agent that ended, is unread and is linked for sure is cleared", () => {
  const named = {
    taskId: undefined,
    taskLinks: [{ taskId: "42", via: "name" }],
  };
  const agents = [
    agent("named", 1, named as Partial<Agent>),
    agent("waiting", 1, { status: "waiting" }),
    agent("running", 1, { status: "running" }),
    agent("read", 1, { unread: false }),
    agent("undated", 1, { updatedAt: "" }),
    agent("failed", 1, { status: "failed", unread: undefined }),
  ];
  assert.deepEqual(cleared(agents, [launch("new", 10)]), ["failed"]);
});

test("A failure that was read still needs an answer, until newer work starts", () => {
  const agents = [agent("failed", 1, { status: "failed", unread: false })];
  assert.deepEqual(cleared(agents, [launch("new", 10)]), ["failed"]);
});
