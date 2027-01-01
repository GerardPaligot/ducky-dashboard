import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Check, type CheckEvent } from "../../shared/schema/checks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import { runLabel } from "../../shared/workflows-words.ts";
import { answerLabel, eventText, whatHappened } from "./checks.ts";

const at = "2026-03-10T10:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const check = (more: Partial<Check> = {}): Check => ({
  ...{ requestId: id, head: "a".repeat(40), base: "main", at, events: [] },
  ...more,
});
const merge = { kind: "merge", at, reason: "All is done." } as const;
const sent: CheckEvent = { kind: "sent", at, to: "ci", requestId: id };

test("Ducky merges by itself only when all that allows it is there", () => {
  const sourceId = "/projects/one";
  const lead: Bot = {
    ...{ id, sourceId, name: "Lead", picture: "duck", kind: "chief" },
    ...{ instructions: "", comments: false },
    settings: { orchestrator: "paseo", account: "one", provider: "codex" },
  };
  const saved = { sourceId, on: true, openPR: true, final: id };
  const merging = { sourceId, by: "lead" as const, since: at, guarded: [] };
  const merges = (workflow: object = {}, by: object = {}, bots = [lead]) =>
    mergesItself(sourceId, {
      bots,
      workflows: {
        ...{ saved: [{ ...saved, ...workflow }], runs: [] },
        merging: [{ ...merging, ...by }],
      },
    });
  assert.equal(merges(), true);
  assert.equal(merges({ on: false }), false);
  assert.equal(merges({ final: undefined }), false);
  assert.equal(merges({}, { by: "you" }), false);
  // Its bot was deleted, or got another kind.
  assert.equal(merges({}, {}, []), false);
  assert.equal(merges({}, {}, [{ ...lead, kind: "reviewer" }]), false);
  assert.equal(mergesItself("/projects/two", { bots: [lead] }), false);
});

test("a check without an answer says if one can still come", () => {
  assert.equal(answerLabel(check()).label, "Checking");
  assert.equal(answerLabel(check({ answer: merge })).label, "Merge");
  const asked: CheckEvent = { kind: "asked", at, reason: "Its agent failed." };
  assert.equal(answerLabel(check({ events: [asked] })).label, "No answer");
});

test("what happened after a check names who did it, once", () => {
  assert.equal(eventText(sent, "Mender"), "Ducky sent it to Mender.");
  assert.equal(eventText(sent), "Ducky sent it to the bot that fixes CI.");
  assert.equal(
    eventText({ ...sent, to: "author", text: "Keep the old name." }),
    "You wrote to the bot that wrote the code: “Keep the old name.”",
  );
  const again: CheckEvent = { kind: "again", at };
  assert.equal(eventText(again), "You asked for a new final check.");
  assert.equal(
    eventText({ ...again, failed: "Its agent failed." }),
    "Its agent failed. Ducky started a new final check once.",
  );
  const asked = { ...again, text: "One room is fine.\nLook at the list." };
  assert.equal(
    eventText(asked, "Boss"),
    "You asked Boss for a new final check: “One room is fine.\nLook at the list.”",
  );
  assert.match(eventText(asked), /^You asked the bot of the final check for/);
  // The words are then from the Chief of Staff, and the owner did not type them here.
  const talk = true;
  assert.equal(
    eventText({ ...sent, to: "author", text: "Keep it.", talk }, "Mender"),
    "You asked for this message to Mender in the conversation: “Keep it.”",
  );
  assert.equal(
    eventText({ ...again, text: "Look again.", talk }),
    "You asked for a new final check in the conversation: “Look again.”",
  );
  assert.equal(
    eventText({ ...again, talk }),
    "You asked for a new final check in the conversation.",
  );
  const merging: CheckEvent = { kind: "merging", at };
  const merged: CheckEvent = { kind: "merged", at, by: "ducky" };
  const kinds = (...events: CheckEvent[]) =>
    whatHappened(check({ events })).map((e) => e.kind);
  assert.deepEqual(kinds(sent, merging), ["sent", "merging"]);
  assert.deepEqual(kinds(sent, merging, merged), ["sent", "merged"]);
});

test("a message without the answer of the owner says why, and if it went out", () => {
  const late: CheckEvent = {
    ...{ kind: "sent", at, to: "author", text: "Keep the old name." },
    ...{ late: true, requestId: id },
  };
  assert.equal(
    eventText(late, "Mender"),
    "Ducky sent this to Mender, because you did not answer for 4 hours: “Keep the old name.”",
  );
  assert.match(
    eventText(late, "Mender", false),
    /^Ducky sends this to .* soon/,
  );
  assert.equal(
    eventText({ kind: "outdated", at, unsent: true }),
    "A new commit came first, so Ducky sent nothing.",
  );
});

test("a merged workflow says who merged it, and not that it stopped", () => {
  const status = (...events: CheckEvent[]) => {
    const { tone, label, detail } = runLabel({
      ...{ id, projectId: id, taskId: "42", title: "Task" },
      ...{ createdAt: at, steps: [] },
      state: { kind: "stopped", step: "final", at, reason: "It is over." },
      checks: [check({ answer: merge, events })],
    } satisfies ShownRun);
    return [tone, label, detail];
  };
  const over = (by: "ducky" | "you") => status({ kind: "merged", at, by });
  assert.deepEqual(over("ducky"), ["passed", "Merged by Ducky", merge.reason]);
  assert.deepEqual(over("you"), ["passed", "Merged by you", merge.reason]);
  assert.deepEqual(status(), ["waiting", "Workflow stopped", "It is over."]);
});

test("a check that asked for a proof says so, and what comes after", () => {
  const answer = { kind: "back", at, reason: "Nobody measured it." } as const;
  assert.equal(answerLabel(check({ answer })).label, "Send back");
  assert.deepEqual(
    answerLabel(check({ answer: { ...answer, points: ["One second."] } })),
    { tone: "running", label: "Ask a reviewer" },
  );
  const over: CheckEvent = { kind: "outdated", at };
  assert.match(eventText(over), /has a new commit/);
  assert.equal(
    eventText({ ...over, reported: true }),
    "Its agent ended, so a new final check follows.",
  );
  assert.equal(
    eventText({ ...over, unchanged: true }),
    "The agent changed no code, so a new final check of the same commit follows.",
  );
  assert.equal(
    eventText({ kind: "again", at, unchanged: true }),
    "The agent changed no code. You asked for a new final check of the same commit.",
  );
});
