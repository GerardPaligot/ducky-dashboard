import { unsentIn } from "../shared/local.ts";
import { planDays } from "../shared/plans.ts";
import { type Result, type Run } from "../shared/schema/workflows.ts";
import { pullMerged, endedAs } from "../shared/workflows-words.ts";
import { isImproving } from "../shared/improvements.ts";
import { followImproved } from "./improvements.ts";
import { followLocal } from "./local.ts";
import { heldUntil } from "./slots-rules.ts";
import {
  git,
  noCode,
  isAtWork,
  isStarted,
  still,
  stop,
  wait,
  withoutProject,
} from "./turns.ts";
import { fixing, solve } from "./workflows-conflicts.ts";
import { finish } from "./workflows-final.ts";
import { followFix } from "./workflows-findings.ts";
import { followPull } from "./workflows-pulls.ts";
import { followLate, followReviews } from "./workflows-reviews.ts";
import { restoredHere } from "./workflows-states.ts";
import {
  type Decided,
  type Decision,
  type Facts,
  type Ready,
} from "./workflows-types.ts";

const endOfSteps = ({ kind: _, ...result }: Ready): Result => result;

// What a workflow does now. It only reads its arguments.
export function decide(run: Run, facts: Facts): Decided {
  const { createdAt, next, result, settled = 0, state } = run;
  const { fixes = [], project, pull, turns, unclear } = facts;
  const ready = state.kind === "ready";
  const at = ready ? (next.final ? "final" : "conflicts") : state.step;
  const only = (decision: Decision): Decided => ({ decision, result });
  // Conflicts can come as long as the pull request is open.
  if (
    !result &&
    // The owner asked for it after the others ended, which can be much later.
    !run.late &&
    at !== "conflicts" &&
    facts.now -
      Math.max(
        ...[Date.parse(createdAt), heldUntil(run, facts.now)],
        Date.parse(run.continuedAt ?? "") || 0,
        facts.resumed ?? 0,
        facts.asked ?? 0,
      ) >
      planDays * 86_400_000
  )
    return only(stop(at, `${planDays} days have passed.`));
  if (project) {
    const { away, kind, reason } = project;
    if (ready && kind !== "silent") return only({ kind: "same" });
    return only(
      kind === "gone"
        ? stop(at, reason)
        : withoutProject(run, at, kind, reason, away),
    );
  }
  if (pull === "unread")
    return only(
      !ready
        ? still(run, at, noCode)
        : next.final
          ? { kind: "same" }
          : wait(at, noCode),
    );
  if (pull?.state === "MERGED")
    return only({
      ...{ kind: "over", step: at },
      reason: pullMerged,
    });
  if (pull?.state === "CLOSED") {
    const reason = `#${pull.number} was closed without a merge.`;
    return only(
      result
        ? { kind: "over", step: at, reason }
        : { ...stop(at, reason), closed: true },
    );
  }
  const { here } = facts;
  if (unclear === "unread" || here === "unread")
    return only(ready ? { kind: "same" } : still(run, at, git));
  if (here?.merged)
    return only({ kind: "over", step: at, reason: endedAs.branch });
  if (unclear)
    return only(
      stop(
        at,
        `Several branches have the name of this launch: ${unclear.join(" and ")}. Keep the one with the work of its agent, delete or rename the other, then choose Resume.`,
      ),
    );
  const last = fixes.length > settled ? fixes.at(-1) : undefined;
  // The fix that the owner started since the stop says more than the last one of Ducky.
  const byOwner = run.resumed && facts.byHand;
  const fix =
    last && pull && !byOwner && fixing(run, last, turns.conflicts, pull);
  if (fix) return only(fix);
  const solved = !!last && !pull?.conflicts && pull?.head !== last.head;
  // Another review of this task can find more after the others, and the owner can want an
  // improvement.
  const more =
    !isAtWork(turns.final) &&
    (facts.local
      ? unsentIn(run.local, facts.local.findings).length > 0
      : isImproving(run));
  const line: Decision =
    result && !more
      ? { kind: "ready", ...result, ...(solved && { solved }) }
      : facts.local
        ? followLocal(run, facts)
        : follow(run, facts);
  const reached = line.kind === "ready" ? endOfSteps(line) : undefined;
  const ended: Decision = ready && !last && !more ? { kind: "same" } : line;
  const work = here?.pull ?? pull;
  const final =
    reached && next.final && work && facts.final
      ? finish(run, facts, work, ended)
      : undefined;
  const found =
    next.conflicts &&
    pull &&
    // An agent of the final check ends first, and that check waits for the code service
    // itself.
    !final?.working &&
    !(final && pull.conflicts === undefined) &&
    // Never between two reviews.
    (reached ||
      (line.kind === "start" &&
        line.step === "review" &&
        !facts.reviews.some(isStarted)))
      ? solve(run, facts, pull)
      : undefined;
  const decision = found ?? final?.decision ?? ended;
  return {
    decision:
      // Its messages can be from before the copy, and only the owner can tell.
      run.next.local &&
      run.restored &&
      (decision.kind === "start" || decision.kind === "local")
        ? stop(
            // Its reviewers can still send their review.
            "during" in decision && decision.during ? "review" : decision.step,
            restoredHere,
          )
        : decision,
    result: reached,
  };
}

// The steps in their order, up to a task that is ready.
function follow(run: Run, facts: Facts): Decision {
  const { reviewed, reviews, turns } = facts;
  if (isImproving(run))
    return followImproved(facts, () => followFix(run, facts));
  // No late reviewer started yet, and the others ended.
  if (run.late && !reviewed) return followLate(run, facts);
  if (turns.fix.kind !== "none" && !(run.late && facts.fixAsked))
    return followFix(run, facts);
  if (reviews.some(isStarted)) return followReviews(run, facts);
  return followPull(run, facts);
}
