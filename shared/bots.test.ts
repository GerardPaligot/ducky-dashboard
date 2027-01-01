import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { folderRepository } from "../services/none/index.ts";
import { workbench } from "./harness.fixture.ts";
import { readHarnesses, type Harnesses } from "./harness.ts";
import {
  asSaved,
  botOf,
  botProblem,
  formatExcess,
  sameBot,
  withBots,
} from "./bots.ts";
import { launchStarts } from "./cleared.ts";
import { defaultFormat } from "./designs.ts";
import { bot as savedBot, botRequest, type Bot } from "./schema/bots.ts";
import { type Assignment, promptLimit } from "./schema/launch.ts";

const bot = (name: string, more: Partial<Bot> = {}): Bot => ({
  ...{ id: name, sourceId: "/app", name, picture: "cat", kind: "implementer" },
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
  assert.equal(says({}), "you started Write the code");
});

test("Two copies of a bot are the same while they start the same agent", () => {
  const one = bot("one");
  assert.ok(sameBot(one, { ...one, name: "New name", picture: "dog" }));
  const { settings } = one;
  for (const change of [
    { kind: "reviewer" },
    { instructions: "Be brief." },
    { comments: true },
    { createsIssues: true },
    { format: "One line." },
    { settings: { ...settings, orchestrator: "orca" } },
    { settings: { ...settings, account: "other" } },
    { settings: { ...settings, provider: "claude" } },
    { settings: { ...settings, model: "large" } },
    { settings: { ...settings, model: "large", reasoning: "high" } },
  ] as Partial<Bot>[])
    assert.ok(!sameBot(one, { ...one, ...change }), JSON.stringify(change));
});

test("A launch with a design refuses another format than the one of its bot", () => {
  const designer = bot("one", { kind: "architect" });
  const start = (format: string) => ({
    bot: { id: "one", instructions: "" },
    profile: "architect" as const,
    design: { kind: "write" as const, format },
  });
  const problem = (format: string, saved: Bot) =>
    botProblem(start(format), "/app", [saved]);
  assert.equal(problem(defaultFormat, designer), undefined);
  assert.match(problem("One line.", designer)!, /changed/);
  const own = { ...designer, format: "One line." };
  assert.equal(problem("One line.", own), undefined);
  assert.match(problem(defaultFormat, own)!, /changed/);
});

test("Only a designer has a format", () => {
  const id = crypto.randomUUID();
  const designer = bot(id, { kind: "architect", format: "One line." });
  assert.ok(savedBot.safeParse(designer).success);
  const saves = (value: Bot) =>
    botRequest.safeParse({ type: "save", bots: [value] }).success;
  assert.ok(saves(designer));
  assert.ok(!saves({ ...designer, kind: "implementer" }));
  assert.ok(!saves({ ...designer, format: " \n" }));
});

test("A folder without a code service also has room for a format", () => {
  const designer = bot("one", { kind: "architect" });
  const excess = (length: number) =>
    formatExcess(
      { ...designer, format: "a".repeat(length) },
      folderRepository("/Users/me/app"),
    );
  assert.equal(excess(1), 0);
  assert.ok(excess(promptLimit.project) > 0);
});

test("A format is measured with the harness of the places that it goes to", () => {
  const designer = bot("one", { kind: "architect" });
  const excess = (places?: Harnesses) =>
    formatExcess(
      { ...designer, format: "a".repeat(promptLimit.project) },
      "example/app",
      places,
    );
  const before = readHarnesses();
  const next = {
    harnesses: [{ place: designer.sourceId, harness: workbench }],
  };
  assert.notEqual(excess(next), excess());
  assert.equal(excess({}), excess());
  assert.deepEqual(readHarnesses(), before);
});

test("A format says by how many characters the prompt is too long", () => {
  const designer = bot("one", { kind: "architect" });
  const excess = (format?: string, instructions = "") =>
    formatExcess({ ...designer, format, instructions }, "example/app");
  assert.equal(excess(), 0);
  const large = excess("a".repeat(promptLimit.project));
  assert.ok(large > 0);
  assert.equal(excess("a".repeat(promptLimit.project - large)), 0);
  assert.equal(excess("a".repeat(promptLimit.project + 1 - large)), 1);
  // The instructions of the bot are in the same prompt.
  assert.equal(
    excess("a".repeat(promptLimit.project - large), "Be brief."),
    10,
  );
  assert.equal(
    formatExcess(
      {
        ...designer,
        kind: "implementer",
        format: "a".repeat(promptLimit.project),
      },
      "example/app",
    ),
    0,
  );
});

test("A bot with the marks of an update can be saved with another one, and keeps them", () => {
  const id = crypto.randomUUID();
  const marked = bot("One", { id, was: "reviewer", alike: true });
  const request = { type: "save", bots: [asSaved(marked)] };
  assert.ok(botRequest.safeParse(request).success);
  assert.equal(withBots([marked], [asSaved(marked)])[0].alike, true);
});
