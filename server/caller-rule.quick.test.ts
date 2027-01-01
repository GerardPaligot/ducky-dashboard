import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Assignment } from "../shared/schema/launch.ts";
import { callerHeader, forOwner } from "../shared/caller.ts";
import { versionHeader } from "../shared/command-version.ts";
import { createCallerRule, verdictOf, type Asked } from "./caller-rule.ts";

const computer = "computer-0000000a";
const now = Date.parse("2026-01-02T10:00:00Z");
const before = (minutes: number) =>
  new Date(now - minutes * 60_000).toISOString();

const from = (...ids: string[]) => ({
  agents: ids.map((id) => ({ tool: "paseo", id })),
  unclear: false,
});

const starting: Asked["launches"][number] = {
  ...{ status: "uncertain", orchestrator: "paseo", createdAt: before(59) },
};

// Ducky started the bot, and the owner started "mine".
const asked = (more: Partial<Asked> = {}): Asked => ({
  ...{ isCommand: true, signs: from("mine"), launches: [], now },
  starts: [
    { requestId: "launch", agentId: "bot" },
    { requestId: "lost", agentId: null },
    { requestId: "far", agentId: computer + "_there" },
  ],
  ...{ parents: [], unread: false, ...more },
});

const bot = (agentId = "bot", launch = "launch") => ({
  ...{ kind: "bot", agentId, launch },
});
const [pass, unclear] = [{ kind: "pass" }, { kind: "unclear" }];
const none = { agents: [], unclear: false };

test("The rule says who runs the command, in this order", () => {
  const cases: [string, Partial<Asked>, object][] = [
    ["the page", { isCommand: false, signs: from("bot") }, pass],
    ["an older command", { signs: undefined }, { kind: "old" }],
    [
      "a bot, which an Assistant or a Chief is too",
      { signs: from("bot") },
      bot(),
    ],
    ["a bot that set another ID", { signs: from("false", "bot") }, bot()],
    [
      "a bot, and its parents are unread",
      { signs: from("bot"), unread: true },
      bot(),
    ],
    ["a child of a bot", { signs: from("child"), parents: ["bot"] }, bot()],
    ["a child, and one more unread", { parents: ["bot"], unread: true }, bot()],
    [
      "an agent tool without an ID",
      { signs: { agents: [], unclear: true } },
      unclear,
    ],
    ["parents that nobody can read", { unread: true }, unclear],
    ["a terminal of the owner", { signs: none }, pass],
    [
      "an agent of the owner, also with a task or in a folder of Ducky",
      {},
      pass,
    ],
    [
      "an agent that the owner started from another one",
      { parents: ["other"] },
      pass,
    ],
  ];
  for (const [says, more, verdict] of cases)
    assert.deepEqual(verdictOf(asked(more)), verdict, says);
});

test("A bot whose ID Ducky does not know yet is unclear", () => {
  const cases: [string, Partial<Assignment>, object][] = [
    ["it starts", {}, unclear],
    ["it waits for its turn", { status: "pending" }, unclear],
    ["it never came", { createdAt: before(60) }, pass],
    ["it failed", { status: "failed" }, pass],
    ["it is known", { agentId: "bot" }, pass],
    [
      "a message to an agent, whose ID is known",
      { existingAgentId: "x" },
      pass,
    ],
    ["in another tool", { orchestrator: "orca" }, pass],
    ["on another computer", { computer }, pass],
  ];
  for (const [says, more, verdict] of cases) {
    const launches = [{ ...starting, ...more }];
    assert.deepEqual(verdictOf(asked({ launches })), verdict, says);
  }
  // A terminal of the owner is no agent of any tool.
  assert.deepEqual(
    verdictOf(asked({ launches: [starting], signs: none })),
    pass,
  );
});

test("The same ID on another computer is another agent", () => {
  const there = bot(computer + "_there", "far");
  for (const [says, id, where, verdict] of [
    ["a bot there", "there", computer, there],
    ["the ID of a bot here", "bot", computer, pass],
    ["the ID of a bot there", "there", undefined, pass],
    // No agent tool gives this one.
    [
      "the ID of a bot there, with its computer",
      computer + "_there",
      undefined,
      unclear,
    ],
  ] as const)
    assert.deepEqual(
      verdictOf(asked({ signs: from(id), computer: where })),
      verdict,
      says,
    );
});

test("A bot is refused whatever Ducky knows of its launch, and the task is the one of its work", async () => {
  const launch = { requestId: "launch", projectId: "project" };
  for (const [says, record, saved, fails] of [
    ["a task of its own", { ...launch, taskId: "own" }, ["own"]],
    ["the task of its work", { ...launch, workflow: "run" }, ["run"]],
    ["a launch that Ducky lost", undefined, []],
    ["a save that fails", launch, [], true],
  ] as const) {
    const tasks: unknown[] = [];
    const notes: string[] = [];
    const rule = createCallerRule({
      changed() {},
      projects: {
        starts: () => [{ requestId: "launch", agentId: "bot" }],
        allAssignments: () => [],
        assignment: () => record,
      },
      workflows: {
        run: (id: string) => (id === "run" ? { taskId: "run" } : undefined),
      },
      refusals: {
        save({ taskId }: { taskId?: string }) {
          if (fails) throw Error("private");
          tasks.push(taskId);
        },
      },
      services: {
        orchestrators: [],
        failures: { note: (text: string) => notes.push(text) },
      },
    } as unknown as Parameters<typeof createCallerRule>[0]);
    const answer = await rule({
      [versionHeader.toLowerCase()]: "2",
      [callerHeader.toLowerCase()]: "paseo:bot",
    });
    assert.deepEqual(answer?.body, { error: forOwner }, says);
    assert.deepEqual([tasks, notes.length], [saved, fails ? 1 : 0], says);
  }
});
