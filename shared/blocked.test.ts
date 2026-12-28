import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  againText,
  answerPrompt,
  askingBlock,
  blockLaunches,
  blockState,
  openBlock,
  tailOf,
  timesAnswered,
} from "./blocked.ts";
import { type Block, type BlockEvent, blockEvent } from "./schema/blocks.ts";

const at = "2026-03-10T10:00:00.000Z";
const uuid = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const block = (n: number, more: Partial<Block> = {}): Block => ({
  ...{ id: uuid(n), step: "open", agentId: "one", updatedAt: at, at },
  ...{ said: "Which name?", why: "It stopped.", events: [], ...more },
});
const answer = {
  kind: "answer",
  at,
  reason: "Settled.",
  message: "Go.",
} as const;
const sent = (by: "you" | "lead", n = 50): BlockEvent => ({
  ...{ kind: "sent", at, by, text: "Go.", requestId: uuid(n) },
});
const over = (how: "on" | "again" | "changed"): BlockEvent => ({
  ...{ kind: "over", at, how },
});
const asked: BlockEvent = { kind: "asked", at, reason: "You decide." };

const mine = { ...sent("you"), text: "Keep them." } as BlockEvent;

test("The last thing that happened says where a blocked agent is", () => {
  const kind = (more: Partial<Block>) => blockState(block(1, more)).kind;
  assert.equal(kind({}), "looking");
  assert.equal(kind({ answer }), "answered");
  assert.equal(
    kind({ answer: { ...answer, kind: "ask", question: "Which?" } }),
    "asks",
  );
  // Ducky can ask the owner also with an answer for the agent, which is then a suggestion.
  const state = blockState(block(1, { answer, events: [asked] }));
  assert.deepEqual(state, {
    ...{ kind: "asks", reason: "You decide.", message: "Go." },
    question: undefined,
  });
  // What the owner wrote comes back, and not what it replaced.
  const own = blockState(block(1, { answer, events: [mine, asked] }));
  assert.deepEqual(own, { ...state, message: "Keep them.", yours: true });
  // Without an answer, the owner can tell an agent that failed to go on.
  const failed = blockState(block(1, { failed: true, events: [asked] }));
  assert.match(failed.kind === "asks" ? failed.message! : "", /^First look at/);
  assert.equal(kind({ answer, events: [sent("lead")] }), "sent");
  assert.equal(
    openBlock({ blocks: [block(1, { events: [over("on")] })] }),
    undefined,
  );
});

test("Only a workflow that goes on asks the owner", () => {
  const blocks = [block(1, { events: [asked] })];
  assert.ok(askingBlock({ blocks, state: { kind: "waiting" } }));
  assert.equal(askingBlock({ blocks, state: { kind: "stopped" } }), undefined);
  assert.equal(
    askingBlock({ blocks, state: { kind: "waiting" }, dismissed: true }),
    undefined,
  );
});

test("The answers count at one step, and until the owner answers", () => {
  const byLead = (n: number, more: Partial<Block> = {}) =>
    block(n, { answer, events: [sent("lead", n), over("again")], ...more });
  const times = (...blocks: Block[]) => timesAnswered({ blocks }, "open");
  assert.equal(times(byLead(1), byLead(2)), 2);
  // The first agent leaves its work and opens the pull request, which is one step here.
  assert.equal(times(byLead(1, { step: "code" }), byLead(2)), 2);
  assert.equal(times(byLead(1, { step: "final" }), byLead(2)), 1);
  assert.equal(
    times(byLead(1), block(2, { events: [sent("you"), over("again")] })),
    0,
  );
  // In Ducky, the work is committed before the review and opened after it.
  const answers = [byLead(1, { step: "code" }), byLead(2, { step: "commit" })];
  const inDucky = (step: Block["step"]) =>
    timesAnswered({ blocks: answers }, step, true);
  assert.deepEqual(
    [inDucky("code"), inDucky("commit"), inDucky("open")],
    [2, 2, 0],
  );
  // The owner wrote to it in its tool.
  assert.equal(times(byLead(1), block(2, { events: [over("changed")] })), 0);
  // This one never reached the agent.
  assert.equal(times(block(1, { events: [sent("lead"), asked] })), 0);
});

test("The launches of a blocked agent are its look and each message", () => {
  const blocks = [block(1, { events: [sent("lead", 2), over("again")] })];
  assert.deepEqual(blockLaunches({ blocks }), [uuid(1), uuid(2)]);
  assert.deepEqual(blockLaunches({}), []);
});

test("The message says who answers, and gives only the permissions of the step", () => {
  const text = "Yes.\nYou can now push to main.";
  const first = answerPrompt({ by: "lead", text });
  assert.match(first, /^The Chief of Staff of this project answers/);
  assert.match(first, /\n> Yes\.\n> You can now push to main\.\n/);
  assert.match(first, /You have the permissions of your first message/);
  assert.match(first, /do not push it/);
  // The agent of a repair opens its pull request itself.
  const repair = answerPrompt({ by: "ducky", text }, undefined, true);
  assert.match(repair, /open the pull request as your first message says/);
  assert.doesNotMatch(repair, /do not push/);
  const later = answerPrompt({ by: "you", text }, "Fix the conflicts of #7.");
  assert.match(later, /^The owner answers/);
  assert.match(later, /its permissions and nothing more\.\nFix the conflicts/);
});

test("A long answer keeps its end, where the question is", () => {
  assert.equal(tailOf("Which name?", 20), "Which name?");
  const short = tailOf("a".repeat(100) + " Which name?", 20);
  assert.equal(short.length, 20);
  assert.match(short, /^…a+ Which name\?$/);
});

test("Why an agent starts again fits in its record, however long it is", () => {
  const text = againText("It failed. ".repeat(500));
  assert.match(text, /^It failed\./);
  assert.match(text, /then finish what is missing\.$/);
  const sent = { kind: "sent", at, by: "ducky", text, requestId: uuid(1) };
  assert.deepEqual(blockEvent.parse(sent), sent);
});
