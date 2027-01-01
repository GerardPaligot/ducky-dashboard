import { openedTerminal } from "../shared/launches.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type PlanState } from "../shared/schema/plans.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { isSuspended } from "../shared/waiting.ts";
import { type Verdict } from "./plans-steps.ts";
import { type Held } from "./slots.ts";
import { heldUntil } from "./slots-rules.ts";
import { type Start } from "./starts.ts";

// Ready but for a place. It keeps its rank until it starts.
export const queue = ({ state }: Start, { note, ...why }: Held): Verdict => {
  const since =
    (state.kind === "waiting" && state.queue?.since) ||
    new Date().toISOString();
  return { kind: "waiting", note, queue: { since, ...why } };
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
    isSuspended(next)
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

// What a check found about a plan, when that is news. Each write of a step writes its whole
// plan again.
export function newState(plan: Start, verdict: Verdict | undefined) {
  if (!verdict || verdict.kind === "ready") return;
  const next = withHold(plan, ranked(plan, verdict));
  return JSON.stringify(next) === JSON.stringify(plan.state) ? undefined : next;
}
