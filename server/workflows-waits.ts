// When a workflow waited too long after its first steps, which have a limit of their own.
import { isLooked, openBlock } from "../shared/blocked.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { undecided } from "./final.ts";
import {
  agentOf,
  isOwnPause,
  timeOf,
  whyOverdue,
  workOf,
  type WaitsFor,
} from "./overdue.ts";
import { heldUntil } from "./slots.ts";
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

// What it waits for since the last check, if it is still at this step.
export const waitsAt = ({ state, waits }: Run, step: StepId) =>
  state.kind === "waiting" && state.step === step ? waits : undefined;

// What a workflow does next, with since when it waits. It stops once that took too long.
export function limitWait(
  run: Run,
  next: Next,
  facts: Facts,
  // Of its project.
  launches: () => Assignment[],
  // `ended` once its first steps did. `merges` while Ducky tries to merge.
  { ended, merges }: { ended: boolean; merges: boolean },
): { next: Next; waits?: Run["waits"] } {
  const { now, resumed = 0 } = facts;
  if (
    next.kind !== "waiting" ||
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
  const own = launches().filter(
    (a) => a.requestId === run.id || a.workflow === run.id,
  );
  // The Chief of Staff looks at the question of this one, so it does not wait for the owner.
  const looked = isLooked(run) ? openBlock(run)!.block.agentId : undefined;
  if (own.some((a) => a.waitsForYou && agentOf(a) !== looked)) return { next };
  const before = waitsAt(run, next.step);
  const what = waitsFor(next, facts, before?.for);
  const waits =
    before?.for === what
      ? before
      : { for: what, since: new Date(now).toISOString() };
  const reason = whyOverdue(
    ...([what, now, timeOf(waits.since), workOf(own).since] as const),
    ...[timeOf(run.continuedAt), heldUntil(run, now), resumed],
  );
  return reason ? { next: stop(next.step, reason) } : { next, waits };
}
