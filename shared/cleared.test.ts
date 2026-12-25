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
