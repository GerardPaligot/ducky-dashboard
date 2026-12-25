import { test } from "node:test";
import assert from "node:assert/strict";
import { botOf } from "./bots.ts";
import { launchStarts } from "./cleared.ts";
import { type Bot } from "./schema/bots.ts";
import { type Assignment } from "./schema/launch.ts";

const bot = (name: string, more: Partial<Bot> = {}): Bot => ({
  ...{ id: name, sourceId: "/app", name, picture: "cat", job: "auto" },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  ...{ instructions: "", comments: false },
  ...more,
});
const launch = (more: Partial<Assignment>): Assignment => ({
  ...{ requestId: "r", projectId: "p", taskId: "1", agentId: "a" },
  ...{ profile: "auto", orchestrator: "paseo", provider: "codex" },
  ...{ createdAt: "2026-01-01T00:00:00Z", status: "started" },
  ...more,
});

test("An agent belongs to the bot that started it, also under a new name or once deleted", () => {
  const start = launch({ botId: "one" });
  const sent = launch({ botId: "two", existingAgentId: "a" });
  const bots = [bot("one", { name: "New name", deleted: true }), bot("two")];
  assert.equal(botOf("a", [sent, start], bots)?.name, "New name");
  // Started before bots, or outside Ducky.
  assert.equal(botOf("a", [sent, launch({})], bots), undefined);
  assert.equal(botOf("a", [sent], bots), undefined);
});

test("The reason of a cleared agent names a bot without its job", () => {
  const says = (more: Partial<Assignment>) =>
    launchStarts([launch(more)], [])[0].what;
  assert.equal(says({ botId: "one" }), "you started a bot");
  assert.equal(says({}), "you started dstack:auto");
});
