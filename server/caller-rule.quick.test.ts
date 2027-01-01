import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Assignment } from "../shared/schema/launch.ts";
import { callerHeader, cannotTell, forOwner } from "../shared/caller.ts";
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
  ...{ signs: from("mine"), launches: [], globals: [], now },
  starts: [
    { requestId: "other", agentId: "other-bot" },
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
    ["an older command", { signs: undefined }, { kind: "old" }],
    [
      "a bot, which an Assistant or a Chief is too",
      { signs: from("bot") },
      bot(),
    ],
    ["a bot that set another ID", { signs: from("false", "bot") }, bot()],
    [
      "a bot that set the ID of another one, which is never the last",
      { signs: from("other-bot", "bot") },
      bot(),
    ],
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

const days = (count: number) => before(count * 24 * 60);

test("A bot in a terminal has no ID, so its launch makes it unclear", () => {
  const inOrca = { ...none, terminal: "orca" };
  const opened: Partial<Assignment> = {
    ...{ orchestrator: "orca", terminal: true, createdAt: days(6) },
  };
  for (const [says, more, verdict, signs = inOrca] of [
    ["it is open", {}, unclear],
    ["Orca listed it later", { status: "started", agentId: "pane" }, unclear],
    ["it starts", { terminal: undefined, createdAt: before(59) }, unclear],
    ["it is old", { createdAt: days(7) }, pass],
    ["another launch has a chat", { terminal: undefined }, pass],
    ["in another tool", { orchestrator: "paseo" }, pass],
    ["on another computer", { computer }, pass],
    ["a terminal without Claude Code or Codex", {}, pass, none],
    [
      "an agent with an ID",
      {},
      pass,
      { agents: [{ tool: "orca", id: "mine" }], unclear: false },
    ],
  ] as [string, Partial<Assignment>, object, Asked["signs"]?][]) {
    const launches = [{ ...starting, ...opened, ...more }];
    assert.deepEqual(verdictOf(asked({ launches, signs })), verdict, says);
  }
});

test("A start without a project is unclear until its agent is known", () => {
  const inOrca = { ...none, terminal: "orca" };
  for (const [says, agentId, askedAt, signs, verdict] of [
    ["it starts", null, before(59), from("mine"), unclear],
    ["it never came", null, before(60), from("mine"), pass],
    ["it is known", "bot", before(1), from("mine"), pass],
    ["an older version", null, null, from("mine"), pass],
    ["a terminal of the owner", null, before(1), none, pass],
    ["in a terminal", null, days(6), inOrca, unclear],
    ["in an old terminal", null, days(7), inOrca, pass],
  ] as [string, string | null, string | null, Asked["signs"], object][])
    assert.deepEqual(
      verdictOf(asked({ globals: [{ agentId, askedAt }], signs })),
      verdict,
      says,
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
        globalRuns: () => [],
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

test("The rule reads what starts, and asks once for each parent in a minute", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const asked: string[] = [];
  const globals: object[] = [];
  const launches: object[] = [];
  const rule = createCallerRule({
    projects: {
      starts: () => [],
      allAssignments: () => launches,
      globalRuns: () => globals,
    },
    services: {
      orchestrators: [
        {
          id: "paseo",
          async parentOf(id: string) {
            asked.push(id);
            if (id === "silent") throw Error("private");
            return id === "mine" ? "first" : undefined;
          },
        },
      ],
    },
  } as unknown as Parameters<typeof createCallerRule>[0]);
  const ask = async (id: string) =>
    (
      await rule({
        [versionHeader.toLowerCase()]: "2",
        [callerHeader.toLowerCase()]: "paseo:" + id,
      })
    )?.body;
  for (const _ of ["GET /api/command", "the change"])
    assert.equal(await ask("mine"), undefined);
  assert.deepEqual(asked, ["mine", "first"]);
  t.mock.timers.tick(60_000);
  await ask("mine");
  assert.equal(asked.length, 4);
  // A failure is asked again.
  for (const _ of [1, 2])
    assert.deepEqual(await ask("silent"), { error: cannotTell });
  assert.equal(asked.length, 6);
  const run = { requestId: "run", agentId: null, askedAt: before(0) };
  globals.push(run);
  assert.deepEqual(await ask("mine"), { error: cannotTell });
  // The launch of a project says where it is.
  launches.push({ ...starting, requestId: "run", orchestrator: "orca" });
  assert.equal(await ask("mine"), undefined);
});
