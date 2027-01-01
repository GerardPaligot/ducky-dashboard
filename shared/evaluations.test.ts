import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  choicesFor,
  commentOf,
  completionState,
  describeCompletion,
  endedAgents,
  fillEnd,
} from "./completions.ts";
import { beginsWork, ideaJob } from "./evaluations.ts";
import { launchPrompt } from "./launch.ts";
import { type CompletionEvent } from "./schema/completions.ts";
import {
  instructionLimit,
  promptLimit,
  type Assignment,
  type LaunchRequest,
} from "./schema/launch.ts";
import { profiles, type ProfileId } from "./schema/profiles.ts";
import { withServices } from "./services.ts";

const id = "11111111-1111-4111-8111-111111111111";
const repository = `${"o".repeat(39)}/${"r".repeat(50)}`;
const at = "2026-01-01T00:00:00.000Z";

const evaluated: CompletionEvent = {
  ...{ kind: "evaluated", at, decision: "dont", reason: "Too slow." },
  principles: { state: "fits", note: "One." },
  goal: { state: "none", note: "None." },
  test: { state: "no", note: "840 ms." },
  proofs: [{ how: "measured", what: "Ten runs." }],
  details: "All of it.",
};

test("The longest instructions still fit in the prompt of an evaluation", () => {
  const request: LaunchRequest = {
    ...{ requestId: id, projectId: id, orchestrator: "paseo" },
    ...{ provider: "claude", profile: ideaJob },
    taskId: `${repository}#${"9".repeat(10)}`,
    instructions: "x".repeat(instructionLimit.project),
  };
  const project = withServices({
    ...{ id, name: "App", repository, sourceId: "/app", workspaceId: "/app" },
    ...{ workspaceName: "Main", tasks: { tracker: "github" } },
  });
  const prompt = launchPrompt(request, {
    ...{ agents: [], errors: {}, prs: [], tasks: [], projects: [project] },
  });
  assert.ok(prompt.length < promptLimit.project, String(prompt.length));
  const filled = fillEnd(prompt, "http://127.0.0.1:1", "k".repeat(43));
  assert.match(filled, /127\.0\.0\.1:1\/api\/end/);
});

test("Only an agent that builds the task, or designs it, begins its work", () => {
  const begin = (more: object) => (profile: ProfileId) =>
    beginsWork({ taskId: "1", profile, ...more });
  const all = profiles.map((p) => p.id);
  assert.deepEqual(all.filter(begin({})), [
    ...["auto", "perf-improver", "architect", "code-simplifier"],
    ...["docs-writer", "security-fixer", "own-writer", "custom"],
  ]);
  assert.deepEqual(all.filter(begin({ prNumber: 7 })), []);
  assert.deepEqual(all.filter(begin({ taskId: undefined })), []);
  const design = { kind: "write", format: "Short." } as const;
  assert.ok(begin({ design })("challenger"));
});

test("The owner can start, close or leave an evaluated idea, and Resume keeps what they did", () => {
  const can = (events: CompletionEvent[], more: object = {}) => {
    const all = choicesFor({ events, taskId: "example/app#1", ...more });
    return Object.entries(all).flatMap(([name, is]) => (is ? [name] : []));
  };
  assert.deepEqual(can([evaluated]), ["complete", "start", "leave"]);
  const left: CompletionEvent = { kind: "left", at };
  assert.deepEqual(can([evaluated, left]), ["complete", "start"]);
  assert.deepEqual(can([evaluated], { restored: true }), [
    ...["complete", "resume"],
  ]);
  const resumed: CompletionEvent = { kind: "resumed", at };
  const state = completionState({ events: [evaluated, left, resumed] });
  assert.ok(state.kind === "evaluated" && state.left);
  const { needsYou } = describeCompletion({
    ...{ events: [evaluated, left], restored: true },
  });
  assert.equal(needsYou, true);
});

test("A stop takes back the click that completes an idea, also after a Resume", () => {
  const approved: CompletionEvent = { kind: "approved", at, comment: "No." };
  const events = [evaluated, approved, { kind: "stopped", at } as const];
  for (const all of [events, [...events, { kind: "resumed", at } as const]]) {
    assert.equal(completionState({ events: all }).kind, "evaluated");
    const can = choicesFor({ events: all, taskId: "example/app#1" });
    assert.ok(can.start && can.leave && can.complete);
  }
});

test("An older answer does not count while its agent works on the idea again", () => {
  const events: CompletionEvent[] = [
    evaluated,
    { kind: "asked", at, reason: "Ducky could not close it." },
  ];
  assert.match(commentOf({ events })!, /^Don't: /);
  const sent = {
    kind: "sent",
    by: "you",
    text: "Again.",
    requestId: id,
  } as const;
  assert.equal(commentOf({ events: [...events, { ...sent, at }] }), undefined);
});

test("An idea that the owner left open still speaks for its agent", () => {
  const launch = { requestId: id, agentId: "a", profile: ideaJob };
  const shown = { id, projectId: id, taskId: "1", title: "", createdAt: at };
  const events: CompletionEvent[] = [evaluated, { kind: "left", at }];
  const found = endedAgents(
    [{ ...shown, events }],
    [launch as unknown as Assignment],
  );
  assert.equal(found.get("a"), "ready");
});
