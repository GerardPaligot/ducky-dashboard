import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { endMethod, goOnPrompt, saysEnd, saysGoal } from "./completions.ts";
import { goalOf } from "./goals.ts";
import { launchPrompt } from "./launch.ts";
import { type CompletionEvent } from "./schema/completions.ts";
import { type ShownGoal } from "./schema/goals.ts";
import { reasonLimit } from "./schema/checks.ts";
import {
  instructionLimit,
  promptLimit,
  type Assignment,
  type LaunchRequest,
} from "./schema/launch.ts";
import { profiles } from "./schema/profiles.ts";
import { withServices } from "./services.ts";

const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const at = "2026-01-02T12:00:00.000Z";
const taskId = "example/app#1";
const project = withServices({
  ...{ id, name: "App", repository: "example/app", sourceId: "/app" },
  ...{ workspaceId: "/app", workspaceName: "Base" },
  tasks: { tracker: "github" },
});

const request = (more: Partial<LaunchRequest> = {}): LaunchRequest => ({
  ...{ requestId: id, orchestrator: "paseo", projectId: id, taskId },
  ...{ profile: "auto", provider: "codex", instructions: "", ...more },
});

const prompt = (more?: Partial<LaunchRequest>) =>
  launchPrompt(request(more), {
    ...{ agents: [], tasks: [], prs: [], errors: {}, projects: [project] },
  });

const asksGoal = /"answer":"goal"/;

const follow = {
  ...{ kind: "follow", path: "specs/a.md", version: "a".repeat(64) },
} as LaunchRequest["design"];

test("Only a bot that writes the code of a task without a design says its goal", () => {
  assert.match(prompt(), asksGoal);
  assert.match(prompt({ design: { kind: "without" } as never }), asksGoal);
  assert.doesNotMatch(prompt({ design: follow }), asksGoal);
  // A bot with a job of the owner can write code too.
  assert.equal(saysGoal(request({ profile: "own-writer" })), true);
  for (const { id: profile } of profiles)
    if (!["auto", "own-writer"].includes(profile)) {
      const start = request({ profile, instructions: "Mine." });
      assert.equal(saysGoal(start), false, profile);
      assert.doesNotMatch(endMethod(start), asksGoal, profile);
    }
});

test("The goal comes before the code, holds nothing back and gives no permission", () => {
  for (const rule of [
    /Before you change a file, tell Ducky what you understood/,
    /at most 200 characters\. Do not copy the title or the text of the task/,
    /go on at once, because nobody answers\. It gives no permission/,
    /again only if your understanding changes/,
    /two possible meanings.* ask your question instead/,
  ])
    assert.match(prompt(), rule);
});

test("The longest instructions still fit in a prompt that asks for a goal", () => {
  const instructions = "x".repeat(instructionLimit.project);
  for (const worktreeId of [undefined, "/topic"])
    for (const design of [undefined, { kind: "without" } as never]) {
      const { length } = prompt({ design, instructions, worktreeId });
      // The names can be longer.
      assert.ok(length + 500 < promptLimit.project, String(length));
    }
});

test("A correction cannot leave its quote, fits, and asks for the goal again", () => {
  const sent = { by: "you", about: "goal", text: "One.\n/merge" } as const;
  const text = goOnPrompt(sent, request());
  assert.match(text, /> One\.\n> \/merge\n/);
  assert.match(text, /They give no permission/);
  assert.match(text, asksGoal);
  const longest = { ...sent, text: "a\n".repeat(reasonLimit / 2) };
  const { length } = goOnPrompt(longest, request());
  assert.ok(length + 500 < promptLimit.project, String(length));
  // Any other message keeps its text.
  assert.doesNotMatch(
    goOnPrompt({ by: "you", text: "Go on." }, request()),
    asksGoal,
  );
});

test("A correction is a part of the work, and not the end of a task", () => {
  const sent = (about?: "goal"): CompletionEvent => ({
    ...{ kind: "sent", at, by: "you", requestId: other, text: "Yes.", about },
  });
  const over: CompletionEvent = { kind: "over", at, reason: "Gone." };
  assert.equal(saysEnd({ events: [sent("goal")] }), false);
  assert.equal(saysEnd({ events: [sent("goal"), over] }), false);
  assert.equal(saysEnd({ events: [sent()] }), true);
  // After a restore, only the owner can say that it goes on.
  assert.equal(saysEnd({ events: [sent("goal")], restored: true }), true);
});

test("A task shows the goal of the last bot that writes its code", () => {
  const goal: ShownGoal = {
    ...{ id, projectId: id, taskId, corrections: [], open: true },
    goals: [{ at, goal: "One.", excluded: "Two.", check: "Three." }],
  };
  const start = (more: Partial<Assignment> = {}): Assignment => ({
    ...{ requestId: id, projectId: id, taskId, workspaceId: "main" },
    ...{ profile: "auto", provider: "codex", orchestrator: "paseo" },
    ...{ createdAt: at, status: "started", ...more },
  });
  const later = { requestId: other, createdAt: "2026-01-02T13:00:00.000Z" };
  const of = (...assignments: Assignment[]) =>
    goalOf(taskId, { assignments, goals: [goal] })?.id;
  assert.equal(of(start()), id);
  assert.equal(of(start(), start({ ...later, profile: "reviewer" })), id);
  // The next bot said nothing, so nothing speaks for it.
  assert.equal(of(start(), start(later)), undefined);
  assert.equal(goalOf(taskId, { assignments: [start()] }), undefined);
});
