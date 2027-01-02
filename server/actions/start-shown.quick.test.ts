import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type StartFacts } from "../../shared/start-defaults.ts";
import { teamLines, textLine, warningsOf } from "./start-shown.ts";

type Team = Parameters<typeof teamLines>[0];

const settings = { orchestrator: "paseo" };
const bee = { id: "bee", name: "Bee", settings };
const moth = { id: "moth", name: "Moth", settings };
const team = {
  ...{ on: true, wanted: [bee], always: [], withoutDesign: [bee, moth] },
  conditional: [{ bot: bee, byLead: false, rule: { lines: 50 } }],
} as unknown as Team;

const usual = {
  ...{ author: undefined, awaited: undefined, evaluated: false },
  ...{ profile: "auto" as const, shared: false },
};

const overview = { agents: [], tasks: [], prs: [] } as unknown as Snapshot;

test("The owner reads the sentences of the page before a start", () => {
  assert.ok(
    teamLines(team, overview, "Cook", {}).includes(
      "Bee reviews only when at least 50 lines changed.",
    ),
  );
  const warnings = (open: number, unchecked: number) =>
    warningsOf(
      {
        ...{ overview, view: overview },
        task: {
          ...{ id: "example/app#1", title: "One", url: "" },
          relations: {
            blockedBy: {
              tasks: Array.from({ length: open }, () => ({
                ...{ id: "example/app#2", title: "Two", completed: false },
              })),
              unchecked,
            },
          },
        },
      } as unknown as StartFacts,
      { ...usual, team },
    );
  const leftOut = "Bee and Moth are left out, because this task has no design.";
  assert.deepEqual(warnings(1, 2), [
    "Blocked by example/app#2 Two. Ducky could not check 2 tasks.",
    leftOut,
  ]);
  assert.deepEqual(warnings(0, 1), [
    "This task may be blocked. Ducky could not check 1 task.",
    leftOut,
  ]);
  assert.deepEqual(warnings(0, 0), [leftOut]);
});

test("A long text of a task is cut in the preview, and an empty one has no line", () => {
  const line = (body: string) => textLine({ body, taskId: "example/app#1" });
  assert.deepEqual(line(" "), []);
  const cut = String(line("a".repeat(400)));
  assert.ok(cut.endsWith("a… --prompts prints all of it."));
  assert.ok(cut.length < 360);
});

// What the command warns about for a start on this task, with what Ducky knows.
const nobody = { ...team, withoutDesign: [] } as Team;
const warned = (
  known: object,
  more: Partial<Parameters<typeof warningsOf>[1]> = {},
  about: object = { task: { id: "example/app#1", title: "One", url: "" } },
) => {
  const all = { ...overview, bots: [bee, moth], ...known };
  return warningsOf(
    { overview: all, view: all, project: { id: "p" }, ...about } as StartFacts,
    { ...usual, team: nobody, ...more },
  );
};

test("A step of a plan that runs warns before a second agent, until it started", () => {
  const step = (key: string, more: object = {}) => ({
    ...{ key, taskId: "example/app#1", botId: "bee", title: key, after: [] },
    ...{ state: { kind: "waiting" }, launchId: "launch " + key, ...more },
  });
  const plan = (kind: string) => ({
    roadmaps: [
      {
        ...{ id: "map", projectId: "p", state: { kind } },
        steps: [
          step("First", { taskId: "example/app#2" }),
          step("Next", { after: [{ step: "First", until: "merged" }] }),
        ],
      },
    ],
  });
  const note =
    "Bee is planned for this task. Starts when the work of “First” is merged.";
  assert.deepEqual(warned(plan("running")), [note]);
  // The owner approved nothing in it yet.
  assert.deepEqual(warned(plan("proposed")), []);
  const agent = { id: "one", launchId: "launch Next", status: "running" };
  const started = { agents: [{ ...agent, taskId: "example/app#1" }] };
  assert.deepEqual(warned({ ...plan("running"), ...started }), []);
});

test("A start for later says who already works there, also on a pull request", () => {
  const run = {
    ...{ id: "r", taskId: "example/app#1", botId: "moth" },
    state: { kind: "waiting" },
  };
  const known = { workflows: { runs: [run] } };
  const awaited = { type: "task", id: "example/app#2" } as const;
  const note =
    "The workflow of Moth is not finished on this task. Ducky asks you again when it is time to start, if this is still true.";
  assert.deepEqual(warned(known, { awaited }), [note]);
  assert.deepEqual(warned(known), []);
  assert.deepEqual(warned({}, { awaited }), []);
  // The work that it waits for is no other one.
  const launch = { requestId: "r", agentId: "one", status: "started" };
  const own = { ...known, assignments: [{ ...launch, ended: true }] };
  const after = { type: "agent", id: "one" } as const;
  assert.deepEqual(warned(own, { awaited: after }), []);
  const tasks = [{ id: "example/app#1", title: "One", url: "" }];
  const pr = { number: 7, title: "Change", url: "", taskIds: [tasks[0].id] };
  assert.deepEqual(warned({ ...known, tasks }, { awaited }, { pr }), [note]);
});

test("An agent that solves the conflicts of its own work warns about its account", () => {
  const author = { orchestrator: "orca", provider: "claude" } as const;
  assert.deepEqual(warned({}, { author: { ...author, account: "one" } }), [
    "Orca also uses this account for the next Claude agents that you start there by hand.",
  ]);
  assert.deepEqual(warned({}, { author }), [
    "Ducky does not know the account of this agent. Orca may use its active account.",
  ]);
  // This tool has no active account.
  const other = { ...author, orchestrator: "paseo" } as const;
  assert.deepEqual(warned({}, { author: other }), []);
});
