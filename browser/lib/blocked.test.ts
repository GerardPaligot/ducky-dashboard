import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Block, type BlockEvent } from "../../shared/schema/blocks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { runLabel } from "../../shared/workflows.ts";
import { answersOf, blockEventText, blockLabel } from "./blocked.ts";
import { withWorkflow } from "./work.ts";

const at = "2026-03-10T10:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const sent = (by: "you" | "lead" | "ducky"): BlockEvent => ({
  ...{ kind: "sent", at, by, text: "Go on.", requestId: id },
});
const over = (how: "on" | "changed"): BlockEvent => ({ kind: "over", at, how });
const block = (more: Partial<Block> = {}): Block => ({
  ...{ id, step: "code", agentId: "one", updatedAt: at, at },
  ...{ said: "Which name?", why: "It stopped.", events: [], ...more },
});
const question = "Can it delete the photos?";
const asks = block({
  answer: { kind: "ask", at, question, message: "No.", reason: "Not said." },
});
const run = (more: Partial<ShownRun> = {}): ShownRun => ({
  ...{ id, projectId: "one", title: "Save space", createdAt: at, steps: [] },
  state: { kind: "waiting", step: "open", note: question, you: true },
  ...{ blocks: [asks], ...more },
});

test("each blocked moment says who answered", () => {
  const label = (...events: BlockEvent[]) =>
    blockLabel(block({ events }), false).label;
  assert.equal(label(), "The Chief of Staff is looking");
  assert.equal(blockLabel(asks, false).label, "Asks you");
  assert.equal(label(sent("lead"), over("on")), "The Chief of Staff answered");
  assert.equal(label(sent("you")), "You answered");
  assert.equal(label(over("changed")), "No answer was sent");
  assert.equal(label(sent("ducky")), "Ducky started it again");
});

test("the task says that Ducky started a failed agent again, without the owner", () => {
  const again = block({ failed: true, events: [sent("ducky")] });
  const { label, tone, detail } = runLabel(
    run({ blocks: [again], state: { kind: "waiting", step: "code" } }),
  );
  assert.equal(tone, "running");
  assert.notEqual(label, "Needs you");
  assert.match(detail!, /so Ducky started it again\.$/);
  assert.match(
    blockEventText(again.events[0], again),
    /^Ducky started it again, with what was already done/,
  );
});

test("an answer that never went out does not count as one", () => {
  const unsent = (by: "you" | "lead"): BlockEvent =>
    ({
      ...{ ...sent(by), kind: "sent", unsent: true },
    }) as BlockEvent;
  const label = (events: BlockEvent[], stopped = false) =>
    blockLabel(block({ events }), stopped).label;
  assert.equal(label([unsent("lead")]), "The answer goes to the agent soon");
  assert.equal(label([unsent("lead"), over("on")]), "No answer was sent");
  assert.equal(label([unsent("you")], true), "No answer was sent");
  const waits = block({ events: [unsent("lead")] });
  assert.match(blockEventText(waits.events[0], waits), /did not send/);
  assert.equal(answersOf([waits]), 0);
});

test("an answer that the owner asked for in the conversation says so", () => {
  const event = { ...sent("you"), talk: true } as BlockEvent;
  assert.equal(
    blockEventText(event, block()),
    "You asked for this message to the agent in the conversation: “Go on.”",
  );
  assert.match(
    blockEventText({ ...event, unsent: true } as BlockEvent, block()),
    /in the conversation, and Ducky did not send it: “Go on\.”$/,
  );
});

test("a stopped workflow looks at nothing and sends nothing", () => {
  const answer = { kind: "answer", at, reason: "Settled.", message: "Go." };
  for (const stopped of [
    block(),
    block({ answer: answer as Block["answer"] }),
    asks,
  ])
    assert.equal(blockLabel(stopped, true).label, "No answer was sent");
  const answered = block({ events: [sent("lead")] });
  assert.equal(blockLabel(answered, true).label, "The Chief of Staff answered");
});

test("the page says that nothing was sent only when it is true", () => {
  const text = (...events: BlockEvent[]) =>
    blockEventText(over("changed"), block({ events }));
  assert.match(text(over("changed")), /Ducky sent nothing/);
  assert.doesNotMatch(text(sent("lead"), over("changed")), /sent nothing/);
});

test("only the answers of the Chief of Staff count on the card of a plan", () => {
  assert.equal(answersOf(), 0);
  assert.equal(
    answersOf([
      block({ events: [sent("lead")] }),
      block({ events: [sent("you")] }),
    ]),
    1,
  );
});

test("a task that asks needs the owner until the answer is on its way", () => {
  assert.deepEqual(runLabel(run()), {
    ...{ tone: "waiting", label: "Needs you", detail: question },
  });
  const request = {
    type: "answer",
    id,
    block: id,
    text: "Keep them.",
  } as const;
  const [after] = withWorkflow({ saved: [], runs: [run()] }, request).runs;
  assert.equal(runLabel(after).tone, "running");
  assert.equal(
    blockLabel(after.blocks![0], false).label,
    "Your answer goes to the agent soon",
  );
  // Another page answered a later one.
  const other = { ...request, block: id.replace(/1$/, "2") };
  const [same] = withWorkflow({ saved: [], runs: [run()] }, other).runs;
  assert.deepEqual(same, run());
});

test("the task says that the Chief of Staff looks, without the owner", () => {
  const looking = run({
    blocks: [block()],
    state: { kind: "waiting", step: "open" },
  });
  assert.deepEqual(runLabel(looking), {
    ...{ tone: "running", label: "The Chief of Staff is looking" },
    detail: undefined,
  });
});
