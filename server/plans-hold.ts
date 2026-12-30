import { openedTerminal } from "../shared/launches.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type PlanState } from "../shared/schema/plans.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { isHeldBack } from "../shared/waiting.ts";
import { type Verdict } from "./plans-steps.ts";
import { heldUntil, type Held } from "./slots.ts";
import { type Start } from "./starts.ts";

// Ready but for a place. It keeps its rank until it starts.
export const queue = (
  { state }: Start,
  { account, by, note, tool }: Held,
): Verdict => {
  const since =
    (state.kind === "waiting" && state.queue?.since) ||
    new Date().toISOString();
  return { kind: "waiting", note, queue: { since, by, account, tool } };
};

// Something else can hold back a start that waited for a place. It then holds back no
// other one, and keeps its rank. Without a note, its condition is not met any more.
export const ranked = ({ state }: Start, next: PlanState): PlanState =>
  next.kind === "waiting" &&
  next.note &&
  !next.queue &&
  state.kind === "waiting" &&
  state.queue
    ? { ...next, queue: { since: state.queue.since } }
    : next;

export const heldOf = ({ state }: Start) => ({
  state,
  heldUntil: state.kind === "waiting" ? state.heldUntil : undefined,
});

// Keeps until when its account or its tool held it back, whatever holds it back now. A plan
// that asks can wait again.
export function withHold(plan: Start, next: PlanState): PlanState {
  if (
    next.kind === "unconfirmed" ||
    (next.kind === "stopped" && !next.asks) ||
    (next.kind === "waiting" && isHeldBack(next.queue))
  )
    return next;
  const until = heldUntil(heldOf(plan), Date.now());
  return until ? { ...next, heldUntil: new Date(until).toISOString() } : next;
}

// A start without an answer. It is never sent again.
export const unconfirmed = (
  { terminal }: Assignment,
  orchestrator: OrchestratorId,
) => ({
  kind: "unconfirmed" as const,
  reason: terminal
    ? openedTerminal(orchestrator)
    : `The start was not confirmed, so Ducky does not try again. Check ${orchestratorNames[orchestrator]}.`,
});
