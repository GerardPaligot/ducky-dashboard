// What the facts and the decision of a workflow say about its blocked agent. `unblock.ts` acts
// on it.
import { backText, longestSaid, placeOf, tailOf } from "../shared/blocked.ts";
import {
  type Block,
  type BlockedStep,
  type BlockEvent,
} from "../shared/schema/blocks.ts";
import { type Publication } from "../shared/schema/publish.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { isAtWork } from "./turns.ts";
import { type Decision, type Facts, type Turn } from "./workflows-types.ts";

// The code service, Git or the tool of the project did not say yet where the task is.
export const isUnclear = (
  { changes, findings, here, local, project, pull, unclear, work }: Facts,
  step: BlockedStep,
) =>
  !!project ||
  [pull, unclear, work, here, findings, changes].includes("unread") ||
  [local?.behind, local?.ready, local?.tree].includes("unread") ||
  (typeof pull === "object" &&
    pull.state === "OPEN" &&
    (pull.conflicts === undefined || (step === "conflicts" && !pull.base)));

export type Blocked = Pick<Block, "launch" | "step">;

// The question that this agent still waits with, inside its turn.
export const stillAsked = (facts: Facts, block: Block) => {
  const turn = turnAt(facts, block);
  return turn.kind === "working" && turn.asks?.id === block.asked!.id;
};

// Whether this question does not wait any more, so somebody answered it. A tool that says
// nothing now, or that does not list the agent, leaves this open.
export const isTaken = (facts: Facts, block: Block, { agents }: Catalog) => {
  const turn = turnAt(facts, block);
  return (
    !!block.asked &&
    turn.kind === "working" &&
    !turn.unread &&
    turn.asks?.id !== block.asked.id &&
    agents.some((a) => a.id === block.agentId)
  );
};

export type Sent = Extract<BlockEvent, { kind: "sent" }>;

export type Pull = Extract<Facts["pull"], object>;

export const restoredCopy =
  "Ducky was restored from a copy, and cannot tell if this agent already got an answer.";

// What the owner or the Chief of Staff says to one question of an agent.
export const textFor = ({ answer }: Block, sent: Sent, i: number) =>
  sent.by === "you"
    ? // One text of the owner answers everything.
      (sent.answers?.[i] ?? sent.text)
    : answer!.answers[i].message;

// Whether Ducky asked for what comes next since the agent was blocked. `sent` has the messages
// that ask for the commit and for the pull request. One from before the block proves nothing.
export const hasMoved = (
  { at, back }: Pick<Block, "at" | "back">,
  sent: (Pick<Publication, "createdAt"> | undefined)[],
) =>
  sent.some((p) => p && Date.parse(p.createdAt) > Date.parse(back?.at ?? at));

// The same block once more, which now waits for the owner. What was answered stays.
export function openAgain(
  { later: _, ...block }: Block,
  now: Pick<Block, "at" | "failed" | "place" | "updatedAt" | "why">,
): Block {
  const { at, failed, place, updatedAt, why } = now;
  const times = (block.back?.times ?? 0) + 1;
  return {
    ...{ ...block, failed, place, updatedAt, why },
    back: { times, at },
    events: [
      ...block.events.filter((e) => e.kind === "sent"),
      { kind: "asked", at, reason: backText(times) },
    ],
  };
}

// What became of the blocked agent.
export function turnAt(
  { reviews, turns }: Facts,
  { launch, step }: Blocked,
): Turn {
  if (step !== "review") return turns[step] ?? { kind: "none" };
  const { silent, turn } = reviews.find((r) => r.requestId === launch) ?? {};
  return silent === "unsure"
    ? { kind: "unsure", rested: true, note: "" }
    : (turn ?? { kind: "none" });
}

// What the agent said, as somebody can answer it. Undefined when nobody can. With `goesOn`, it
// only has to go on, so its last words are enough.
export function usableAnswer(
  { text = "", whole }: { text?: string; whole: boolean },
  goesOn: boolean,
): string | undefined {
  if (goesOn) return tailOf(text, longestSaid);
  return whole && text.trim() && text.length <= longestSaid ? text : undefined;
}

// Why the owner is asked after a look that ended.
export const noAnswerReason = (turn: Turn) =>
  "The Chief of Staff gave no answer. " +
  (turn.kind === "lost"
    ? turn.reason
    : turn.kind === "unsure"
      ? turn.note
      : "Its agent ended without one.");

// The step of the workflow that waits meanwhile.
export const placeIn = (
  { next }: Run,
  block: Pick<Block, "design" | "failed" | "place" | "step">,
) => placeOf(block, !!next.local);

// Something did not answer, or needs some time, so nothing is known about the block.
export function isUnread(decision: Decision, facts: Facts, block: Blocked) {
  const turn = turnAt(facts, block);
  return (
    decision.kind === "waiting" &&
    (isUnclear(facts, block.step) ||
      turn.kind === "unsure" ||
      isAtWork(turn) ||
      ("rested" in turn && !turn.rested))
  );
}

// Its tool cannot tell any more how the turn of the blocked agent ended, and the decision
// comes only from that. It ended well before its block.
export const isUnsure = (
  decision: Decision,
  facts: Facts,
  block: Blocked,
  place: StepId,
) =>
  turnAt(facts, block).kind === "unsure" &&
  !isUnclear(facts, block.step) &&
  (decision.kind === "note"
    ? decision.event.kind === "asked"
    : decision.kind === "waiting" ||
      (decision.kind === "stopped" &&
        !decision.closed &&
        decision.step === place));

export const why = (decision: Decision) =>
  "reason" in decision
    ? decision.reason
    : "note" in decision
      ? decision.note
      : decision.kind === "note" && "reason" in decision.event
        ? decision.event.reason
        : undefined;

// How a block ends once the decision is about something else.
export const endOf = (
  decision: Decision,
  { pull }: Facts,
  place: StepId,
): Pick<Extract<BlockEvent, { kind: "over" }>, "how" | "reason"> =>
  decision.kind === "stopped" ||
  (decision.kind === "note" && decision.event.kind === "asked") ||
  (decision.kind === "over" &&
    typeof pull === "object" &&
    pull.state === "CLOSED") ||
  (decision.kind === "waiting" && decision.you && decision.step === place)
    ? { how: "ended", reason: why(decision) }
    : { how: "on" };
