// When a workflow waited too long after its first steps, which have a limit of their own.
import { codeName } from "../services/index.ts";
import { isLooked, openBlock } from "../shared/blocked.ts";
import { agentIdOf } from "../shared/launches.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { undecided } from "./final.ts";
import {
  agentHours,
  isOwnPause,
  noPlace,
  placeHours,
  timeOf,
  whyOverdue,
  workOf,
  type WaitsFor,
} from "./overdue.ts";
import { heldUntil } from "./slots-rules.ts";
import { stop } from "./turns.ts";
import { type Facts, type Next, type Waiting } from "./workflows-types.ts";

const cannotRead = ({ here, project, pull, unclear }: Facts) =>
  !!project || [here, pull, unclear].includes("unread");

// What it waits for now. While nothing can be read, that is what it was before.
const waitsFor = (
  { note, queue }: Waiting,
  facts: Facts,
  before?: WaitsFor,
): WaitsFor =>
  queue
    ? "place"
    : cannotRead(facts)
      ? (before ?? "service")
      : note === undecided
        ? "service"
        : "agent";

// Why it stops, and what the owner can look at before Resume.
function whyLate(what: WaitsFor, { note }: Waiting, facts: Facts) {
  if (what === "place") return `${noPlace} Check the agents that run.`;
  if (note === undecided)
    return `${codeName()} did not decide in ${placeHours} hours if the pull request has conflicts. Check it there.`;
  // The note says who does not answer.
  if (cannotRead(facts))
    return `${note ?? "Ducky cannot check it."} ${what === "agent" ? agentHours : placeHours} hours have passed. Check ${what === "agent" ? "its agent" : "the connection"}.`;
  return `Its agent did not end after ${agentHours} hours. Check it.`;
}

// What it waits for since the last check, if it is still at this step.
export const waitsAt = ({ state, waits }: Run, step: StepId) =>
  state.kind === "waiting" && state.step === step ? waits : undefined;

// What a workflow does next, with since when it waits. It stops once that took too long.
export function limitWait(
  run: Run,
  next: Next,
  facts: Facts,
  // Its own.
  launches: () => Assignment[],
  // `ended` once its first steps did. `merges` while Ducky tries to merge.
  { ended, merges }: { ended: boolean; merges: boolean },
): { next: Next; waits?: Run["waits"] } {
  const { now, resumed = 0 } = facts;
  if (
    next.kind !== "waiting" ||
    // Nothing goes on there, and nobody can say for how long.
    next.away ||
    !(ended || run.result || run.late || next.step === "conflicts") ||
    // The owner has to act, or chose this pause. CI has a day, as `decideFinal` says.
    next.you ||
    next.project === "missing" ||
    isOwnPause(next.queue) ||
    next.ci ||
    // It asks the owner itself after a day, but not while the default branch is broken.
    merges
  )
    return { next };
  const own = launches();
  // The Chief of Staff looks at the question of this one, so it does not wait for the owner.
  const looked = isLooked(run) ? openBlock(run)!.block.agentId : undefined;
  // Nobody waits for its answer about the reviewers for more than 5 minutes.
  const choices = new Set(run.choices?.map((c) => c.id));
  if (
    own.some(
      (a) =>
        a.waitsForYou && agentIdOf(a) !== looked && !choices.has(a.requestId),
    )
  )
    return { next };
  const before = waitsAt(run, next.step);
  const what = waitsFor(next, facts, before?.for);
  const waits =
    before?.for === what
      ? before
      : { for: what, since: new Date(now).toISOString() };
  const isOver = whyOverdue(
    ...([what, now, timeOf(waits.since), workOf(own).since] as const),
    ...[timeOf(run.continuedAt), heldUntil(run, now), resumed],
  );
  return isOver
    ? { next: stop(next.step, whyLate(what, next, facts)) }
    : { next, waits };
}
