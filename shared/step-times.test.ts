import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "./schema/agents.ts";
import { type Assignment } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { chainsOf, isLate, usualOf, workingIn } from "./step-times.ts";

const minute = 60_000;
const at = (minutes: number) =>
  new Date(Date.UTC(2026, 0, 1) + minutes * minute).toISOString();
const minutes = (count: number) =>
  Array.from({ length: count }, (_, i) => (i + 1) * minute);

const launch = (
  requestId: string,
  agentId: string | undefined,
  profile: ProfileId,
  start: number,
  more: Partial<Assignment> = {},
): Assignment => ({
  ...{ requestId, agentId, profile, createdAt: at(start) },
  ...{ projectId: "p", orchestrator: "paseo", provider: "codex" },
  status: "started",
  ...more,
});

const idsOf = (assignments: Assignment[]) =>
  chainsOf(assignments).map((chain) => chain.map((a) => a.requestId));

test("The usual time needs 20 steps, and leaves out the ends", () => {
  assert.equal(usualOf(minutes(19)), undefined);
  assert.deepEqual(usualOf(minutes(20)), {
    ...{ from: 3 * minute, to: 18 * minute },
  });
});

test("Only the last 50 steps count", () => {
  const last = minutes(50);
  assert.deepEqual(usualOf([...last, 900 * minute]), usualOf(last));
});

test("A step is late after twice the end of its usual time, and after 10 minutes", () => {
  const long = { from: 5 * minute, to: 20 * minute };
  assert.equal(isLate(40 * minute, long), false);
  assert.equal(isLate(40 * minute + 1, long), true);
  const short = { from: minute, to: 2 * minute };
  assert.equal(isLate(10 * minute, short), false);
  assert.equal(isLate(10 * minute + 1, short), true);
  assert.equal(isLate(900 * minute, undefined), false);
});

test("An answer goes on with the step before it", () => {
  const all = [
    // The latest first, as the store gives them.
    launch("other", "b", "reviewer", 9),
    launch("next", "a", "review-fixer", 8),
    launch("second", undefined, "block-fixer", 6, { existingAgentId: "a" }),
    // At the same time as the launch that it goes on with.
    launch("first", undefined, "block-fixer", 1, { existingAgentId: "a" }),
    launch("start", "a", "auto", 1),
    // Nobody knows what this one goes on with.
    launch("alone", "c", "block-fixer", 2),
    launch("failed", "a", "reviewer", 3, { status: "failed" }),
    launch("lost", undefined, "reviewer", 3),
  ];
  const expected = [["other"], ["start", "first", "second"], ["next"]];
  assert.deepEqual(idsOf(all), expected);
  assert.deepEqual(idsOf(all.toReversed()).sort(), expected.toSorted());
});

test("A step at work is the one that its first launch began", () => {
  const agent = (id: string): Agent => ({
    ...{ id, orchestrator: "paseo", canStop: true, canOpen: true },
    ...{ title: "Work", provider: "codex", status: "running" },
    updatedAt: at(30),
  });
  const working = workingIn({
    agents: [agent("a"), agent("alone")],
    chains: chainsOf([
      launch("answer", undefined, "block-fixer", 20, { existingAgentId: "a" }),
      launch("start", "a", "auto", 1, { botId: "bot" }),
      launch("only", "alone", "block-fixer", 2),
    ]),
    ...{ errors: {}, runs: [{ id: "start" }] },
    isEnded: (id) => id === "start",
    askedOf: () => ({ asked: 0 }),
    usualFor: () => undefined,
  });
  assert.deepEqual(
    working.map((w) => [w.id, w.use, w.botId, w.startedAt, w.runId]),
    [["start", "auto", "bot", at(1), "start"]],
  );
});

test("A message about the findings has the task of its workflow", () => {
  const working = workingIn({
    agents: [
      {
        ...{ id: "a", orchestrator: "paseo", canStop: true, canOpen: true },
        ...{ title: "Work", provider: "codex", status: "running" },
        updatedAt: at(30),
      },
    ],
    chains: chainsOf([
      launch("message", undefined, "findings-fixer", 20, {
        ...{ existingAgentId: "a", workflow: "run", taskId: undefined },
      }),
    ]),
    ...{ errors: {}, runs: [{ id: "run", taskId: "example/app#1" }] },
    isEnded: () => false,
    askedOf: () => ({ asked: 0 }),
    usualFor: () => undefined,
  });
  assert.deepEqual(
    working.map((w) => [w.id, w.runId, w.taskId]),
    [["message", "run", "example/app#1"]],
  );
});

test("An agent that waits says since when, unless its task does", () => {
  const asks = (more: Partial<Agent>, openSince?: string) =>
    workingIn({
      agents: [
        {
          ...{ id: "a", orchestrator: "paseo", canStop: true, canOpen: true },
          ...{ title: "Work", provider: "codex", status: "waiting" },
          updatedAt: at(30),
          ...more,
        },
      ],
      chains: chainsOf([launch("start", "a", "auto", 1)]),
      ...{ errors: {}, runs: [] },
      isEnded: () => false,
      askedOf: () => ({ asked: 0, openSince }),
      usualFor: () => undefined,
    }).map((w) => w.waitsSince);
  assert.deepEqual(asks({}, at(20)), [at(20)]);
  // The results did not see it yet.
  assert.deepEqual(asks({}), [at(30)]);
  assert.deepEqual(asks({ status: "running" }, at(20)), [undefined]);
  assert.deepEqual(asks({ asksInTask: true }), []);
  assert.deepEqual(asks({ status: "idle" }), []);
});

test("A conversation is no step", () => {
  const working = (use: ProfileId) =>
    workingIn({
      agents: [
        {
          ...{ id: "a", orchestrator: "paseo", canStop: true, canOpen: true },
          ...{ title: "Talk", provider: "codex", status: "running" },
          updatedAt: at(1),
        },
      ],
      chains: chainsOf([launch("start", "a", use, 1)]),
      ...{ errors: {}, runs: [] },
      isEnded: () => false,
      askedOf: () => ({ asked: 0 }),
      usualFor: () => undefined,
    }).length;
  assert.deepEqual([working("auto"), working("project-lead")], [1, 0]);
});
