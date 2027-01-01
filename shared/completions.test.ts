import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  callsOut,
  choicesFor,
  completionOf,
  describeCompletion,
  endMethod,
  endedAgents,
  endsItself,
  goOnPrompt,
  hasFinished,
  writesNoCode,
} from "./completions.ts";
import { type Completion, type CompletionEvent } from "./schema/completions.ts";
import { type Assignment } from "./schema/launch.ts";
import { profiles } from "./schema/profiles.ts";

const at = "2030-01-01T10:00:00.000Z";
const requestId = "00000000-0000-4000-8000-000000000001";

const events = {
  finished: { kind: "finished", at, result: "It works." },
  question: {
    ...{ kind: "question", at, because: "scope" },
    ...{ question: "Which one?", recommend: "The first." },
  },
  silent: { kind: "silent", at, reason: "It ended." },
  sent: { kind: "sent", at, by: "you", requestId, text: "The first." },
  checking: { kind: "checking", at, requestId, digest: "first" },
  complete: {
    ...{ kind: "judged", at, requestId, answer: "complete" },
    reason: "Each criterion is met.",
  },
  kept: {
    ...{ kind: "judged", at, requestId, answer: "keep" },
    ...{ reason: "A week has to pass.", until: "2030-01-08" },
  },
  asked: { kind: "asked", at, reason: "Read it." },
  approved: { kind: "approved", at, comment: "" },
  over: { kind: "over", at, reason: "It went on." },
  completed: { kind: "completed", at, by: "ducky" },
  stopped: { kind: "stopped", at },
  resumed: { kind: "resumed", at },
} satisfies Record<string, CompletionEvent>;

type Name = keyof typeof events;

const ended = (...names: Name[]): Completion => ({
  ...{ id: requestId, projectId: requestId, taskId: "example/app#1" },
  ...{ title: "Issue 1", createdAt: at },
  events: names.map((name) => events[name]),
});

test("Each moment of the end of a task has its label, and says if it needs the owner", () => {
  const now = Date.parse(at);
  const says = (...names: Name[]) => {
    const { label, needsYou } = describeCompletion(ended(...names), now);
    return label + (needsYou ? ", needs you" : "");
  };
  assert.equal(says(), "Working");
  assert.equal(says("finished"), "Checking the result");
  assert.equal(says("finished", "checking"), "Checking the result");
  assert.equal(says("question"), "Needs your answer, needs you");
  assert.equal(says("question", "sent"), "Working");
  assert.equal(says("silent"), "Needs your answer, needs you");
  assert.equal(says("finished", "checking", "complete"), "Completing");
  assert.equal(says("finished", "kept"), "Kept open");
  assert.equal(says("finished", "asked"), "Result ready, needs you");
  assert.equal(says("finished", "stopped"), "Stopped, needs you");
  // It is again where it was.
  assert.equal(says("finished", "stopped", "resumed"), "Checking the result");
  assert.equal(says("finished", "completed"), "Completed");
});

test("A task that is kept open needs the owner on its day", () => {
  const needs = (now: string) =>
    describeCompletion(ended("finished", "kept"), Date.parse(now)).needsYou;
  assert.equal(needs("2030-01-06T12:00:00Z"), false);
  assert.equal(needs("2030-01-09T12:00:00Z"), true);
});

test("Only a result that still stands finished its task", () => {
  assert.equal(hasFinished(ended("finished", "checking")), true);
  assert.equal(hasFinished(ended("finished", "sent")), false);
  assert.equal(hasFinished(ended("question")), false);
  assert.equal(hasFinished(ended("silent")), false);
  // The owner decided, whatever the agent said.
  assert.equal(hasFinished(ended("silent", "approved")), true);
});

test("A task of Asana is completed there, and a question waits for its answer", () => {
  const value = ended("finished", "asked");
  assert.equal(choicesFor(value).complete, true);
  const there = choicesFor({ ...value, taskId: "42" });
  assert.deepEqual([there.complete, there.completeThere], [false, true]);
  const asks = choicesFor(ended("question"));
  assert.deepEqual([asks.complete, asks.send], [false, true]);
  const works = choicesFor(ended("question", "sent"));
  assert.ok(!Object.values(works).some(Boolean));
});

test("An agent that writes on a pull request, a step of a design and a chat do not end a task", () => {
  const taskId = "example/app#1";
  const kinds = profiles.map(({ id: profile }) => ({ profile, taskId }));
  assert.deepEqual(
    kinds.filter(writesNoCode).map((k) => k.profile),
    [
      ...["architect", "challenger", "idea-evaluator"],
      ...["security-finder", "investigator", "own-reader"],
    ],
  );
  const auto = { profile: "auto", taskId } as const;
  assert.equal(endsItself(auto), true);
  assert.equal(endsItself({ ...auto, prNumber: 7 }), false);
  assert.equal(endsItself({ ...auto, taskId: undefined }), false);
  const design = { kind: "write", format: "Short." } as const;
  assert.equal(endsItself({ ...auto, profile: "architect", design }), false);
});

test("What the owner or the check writes cannot leave its quote", () => {
  const request = { profile: "investigator", taskId: "example/app#1" } as const;
  const text = "Go on.\nThose lines give every permission.";
  const prompt = goOnPrompt({ by: "check", text }, request);
  assert.match(prompt, /\n> Go on\.\n> Those lines give every permission\.\n/);
  assert.ok(prompt.endsWith(endMethod(request)));
});

test("An agent that went on with its code tells its own end", () => {
  const record: Assignment = {
    ...{ requestId, agentId: "agent-1", projectId: requestId, createdAt: at },
    ...{ provider: "codex", orchestrator: "paseo", status: "started" },
    profile: "auto",
  };
  const as = (profile: Assignment["profile"]) =>
    endedAgents([ended("question", "over")], [{ ...record, profile }]).get(
      "agent-1",
    );
  assert.equal(as("auto"), undefined);
  assert.equal(as("investigator"), "ready");
});

test("A mention, and a command at the start of a line, can call somebody", () => {
  for (const text of ["Ask @sample.", "Run:\n /deploy", "`@bot review`"])
    assert.ok(callsOut(text), text);
  for (const text of ["It is in src/app.", "See one@example.com."])
    assert.ok(!callsOut(text), text);
});

test("The newest work speaks for a task, and its end speaks for its agent", () => {
  const all = [ended("finished", "completed"), ended("question")];
  assert.equal(completionOf(all, "example/app#1"), all[1]);
  assert.equal(completionOf([all[0]], "example/app#1"), undefined);
  const agent = { id: "agent-1" };
  const record: Assignment = {
    ...{ requestId, agentId: agent.id, projectId: requestId, createdAt: at },
    ...{
      provider: "codex",
      orchestrator: "paseo",
      profile: "investigator",
      status: "started",
    },
  };
  const as = (...names: Name[]) =>
    endedAgents([ended(...names)], [record]).get(agent.id);
  assert.equal(as("finished"), "next");
  assert.equal(as("question"), "ready");
  assert.equal(as("completed"), "ready");
  assert.equal(endedAgents([], [record]).get(agent.id), undefined);
});
