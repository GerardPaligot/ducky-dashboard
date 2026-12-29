import { shownFiles, type LocalWork } from "../shared/schema/local.ts";
import { isWritten, hasCode } from "../shared/tasks.ts";
import { codeName } from "../services/index.ts";
import {
  pausedReason,
  resumedAt,
  toolOff,
  usesTool,
} from "../shared/services.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import {
  askOf,
  checkBlanks,
  checkState,
  fillCheck,
  fillMissing,
  lastCheck,
  mayMerge,
  ownerWords,
  toTryOf,
} from "../shared/final.ts";
import { isBeingFixed, openThreads } from "../shared/findings.ts";
import { holdsMerges } from "../shared/health.ts";
import {
  fillWorktree,
  isLaunchBranch,
  justLaunched,
  isNumbered,
  launchBranch,
} from "../shared/launch.ts";
import { agentOf, endOf, hasRested, launchesOn } from "../shared/launches.ts";
import {
  countFindings,
  fillLocal,
  reviewSummary,
  secretNote,
  unansweredIn,
} from "../shared/local.ts";
import { pausedNote, planDays } from "../shared/plans.ts";
import { pointsText, type ReportWay } from "../shared/reports.ts";
import { whySkipped } from "../shared/rules.ts";
import {
  askingBlock,
  blockState,
  openBlock,
  chiefOf,
  choiceOf,
  inOneMessage,
  isOfOwner,
  noChief,
  placeOf,
} from "../shared/blocked.ts";
import { type WorkEdit } from "../shared/edits.ts";
import { type BlockedStep, type BlockEvent } from "../shared/schema/blocks.ts";
import { type Check, type CheckEvent } from "../shared/schema/checks.ts";
import {
  conflictLimit,
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type Design } from "../shared/schema/designs.ts";
import { canPost, type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { teamId } from "../shared/schema/team.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import {
  stepId,
  type Result,
  type Reviewed,
  type Run,
  type RunState,
  type StepId,
  type LaterId,
  type WorkflowRequest,
} from "../shared/schema/workflows.ts";
import {
  opensItself,
  pullMerged,
  canResume,
  canReview,
  canStop,
  currentCheck,
  fillBlanks,
  fillBranch,
  isWatching,
  restoredReason,
  reviewersOfRun,
  resumedState,
  showRun,
  handlesConflicts,
  letsMerge,
  triggers,
  unresolved,
  workflowOf,
  endedAs,
} from "../shared/workflows.ts";
import { type Agents } from "./agents.ts";
import {
  asked,
  authorWorks,
  decideFinal,
  isSpent,
  mergeChecked,
  mergeOf,
  undecided,
  waitsFor,
  type FinalFacts,
  type Merged,
} from "./final.ts";
import { whyNotAgain, whyOwner } from "./blocks.ts";
import { createCompletions } from "./completions.ts";
import { undecided as openDesigns } from "./decisions.ts";
import { type DesignEngine } from "./designs.ts";
import { type Worktrees } from "./git.ts";
import { type Planning } from "./launch-planning.ts";
import { launch } from "./launch.ts";
import { giveReport } from "./reports.ts";
import { readFiles } from "./reviews.ts";
import { hashOf } from "./leads.ts";
import {
  accessTo,
  hiddenIn,
  seenBy,
  type Access,
  type Hidden,
} from "./linked.ts";
import {
  failedNote,
  followLocal,
  heard,
  isBehind,
  isNewer,
  readReady,
  readTree,
  unsentIn,
  type LocalFacts,
  type Work,
} from "./local.ts";
import {
  notInDucky,
  toolErrors,
  unanswered,
  uncheckedTools,
} from "./messages.ts";
import {
  describeAgents,
  type Asking,
  type Catalog,
  type Directory,
  noDefaultBranch,
  branchHere,
  countBeyondAll,
  forkHere,
  countHere,
} from "./orchestrators/index.ts";
import { nothingToSend, publish } from "./publish.ts";
import { Refusal } from "./refusal.ts";
import { createReturns, goOf } from "./returns.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import {
  askedIn,
  committingOf,
  reviewerAsked,
  heldUntil,
  openingOf,
  heardBy,
  silent,
  toStart,
  toTalk,
  type Held,
  type Launcher,
  type Slots,
  withOwner,
} from "./slots.ts";
import { byKey } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import {
  beforeLate,
  blockedAt,
  git,
  noCode,
  hasEnded,
  hasFailed,
  isAtWork,
  isStarted,
  pending,
  reviewing,
  still,
  stop,
  wait,
  withoutProject,
} from "./turns.ts";
import { createTalking, type Listener } from "./talking.ts";
import { type Talks } from "./talks.ts";
import { createUnblock } from "./unblock.ts";
import { changeBlock, workAt } from "./works.ts";
import { alone } from "./worktrees.ts";

// What became of the agent of a step.
export type Turn =
  // The step was never started.
  | { kind: "none" }
  // Or it may work, or it did not start yet. `unread` when its tool does not answer.
  // `asks` when it waits for an answer inside its turn, and its tool can give it one.
  | { kind: "working"; note?: string; unread?: true; asks?: Asking }
  // `rested` once the code service has had the time to show its work.
  | { kind: "done"; rested: boolean }
  // It is at rest, and its tool cannot tell how it ended.
  | { kind: "unsure"; rested: boolean; note: string }
  // It will not finish the step. `gone` when its tool does not have it any more.
  // `hidden` when that tool shows nothing of the project now, and then `gone` only if the
  // agent was at rest before. `failed` when its tool says so, and it is still there.
  | {
      kind: "lost";
      reason: string;
      gone?: true;
      hidden?: Hidden;
      failed?: true;
    };

// Why nothing can be known about a project.
type Doubt = { kind: Exclude<Access["kind"], "ready">; reason: string };

// A reviewer, with the name of its bot. One that the owner started has no request.
export type Review = {
  name: string;
  posts: boolean;
  requestId?: string;
  turn: Turn;
  // Only in Ducky: how it ended without a review.
  silent?: "done" | "unsure";
};

export type Pull = {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  // Absent once it ended.
  branch?: string;
  head?: string;
  draft?: boolean;
  // Absent while the code service has not decided.
  conflicts?: boolean;
  // The commit of its base branch, and the name of that branch.
  base?: string;
  into?: string;
  ci?: PR["ci"];
  // Absent when Ducky could not read it.
  intoDefault?: boolean;
};

// A fix of conflicts that Ducky started, and the two commits that did not merge.
type Fix = { head?: string; base?: string };

type Found = {
  head: string;
  // The robot comments that can be sent.
  open: number[];
  unresolved: number;
  // An agent already answered one of them.
  answered: boolean;
  // The text of the review has some, which have no thread.
  inText: boolean;
};

// "unread" when the code service did not answer.
export type Facts = {
  now: number;
  // When its project went on after its last pause, or now while it is paused.
  resumed?: number;
  project?: Doubt;
  // For the conflicts, the turn of the latest fix, unless it is over. For the final
  // check, the one of the last agent that it started.
  turns: Record<Exclude<StepId, "review" | "commit">, Turn> & {
    // Only for a task that is reviewed in Ducky.
    commit?: Turn;
    // Only before the workflow, while its design is written.
    design?: Turn;
  };
  // In the order of the approved steps, without those that a review of the owner replaces.
  reviews: Review[];
  // The fixes of conflicts that Ducky started, the latest last.
  fixes?: Fix[];
  // A fix of this commit that the owner started.
  byHand?: "working" | "ended" | Hidden;
  // Absent when there is none.
  pull?: Pull | "unread";
  // The branch of the launch, as its tool named it. Only once a step can need it.
  branch?: string;
  // Why nobody can tell which one it is: several local ones fit, or Git did not answer.
  unclear?: string[] | "unread";
  // The commit that the reviews are about.
  reviewed?: string;
  // The owner started one of the reviews since the workflow stopped.
  reviewedByHand?: true;
  // Ducky already asked for a fix, and it was before that review, or before the late one.
  fixAsked?: boolean;
  // An agent works on the branch, whoever started it. Only for a late reviewer.
  fixing?: boolean;
  // What changed in the worktree of the pull request since the reviews started, and what
  // to do, in sentences. Only once every review ended, and before the fix.
  changes?: string[] | "unread";
  // Only once every review, or the fix, ended.
  findings?: Found | "unread";
  // What its first agent left in its worktree. Only where the owner opens the pull request
  // and the agent can go on without the owner.
  work?: "some" | "none" | "unread";
  // Only with a final check, once the pull request is open.
  final?: Pick<
    FinalFacts,
    "seenAt" | "merges" | "mergedAt" | "heldAt" | "fixing" | "again" | "unread"
  >;
  // Only for a task that is reviewed in Ducky.
  local?: LocalFacts;
  // Only for one that stays on this Mac, once it has a commit: its last commit, in the place
  // of its pull request, and whether the default branch has it.
  here?: { pull: Pull; merged: boolean } | "unread";
};

// `blocked` when only the end of its agent keeps the step from going on, so that the agent
// can start again or get an answer, and `launch` for one of several reviewers. No run keeps
// them.
// With `onlyYou`, nobody but the owner answers the agent, and it says why.
type Blockable = { blocked?: BlockedStep; launch?: string; onlyYou?: string };

export type Waiting = Extract<RunState, { kind: "waiting" }> & Blockable;

export type Stopped = Omit<Extract<RunState, { kind: "stopped" }>, "at"> &
  Blockable;

type Ready = Omit<Extract<RunState, { kind: "ready" }>, "at">;

// When it ends, `advance` says when.
export type Next = Waiting | Stopped | Ready;

export type Decision =
  | Next
  | { kind: "start"; step: "open" | "commit" }
  | {
      kind: "start";
      step: Exclude<LaterId, "final">;
      pull: Pull;
      findings: number[];
    }
  // The author committed the work, or a late reviewer reads a later commit.
  | { kind: "committed"; work: Work }
  // The reviewers, or the message about these findings, before the pull request.
  | { kind: "local"; step: "review" }
  | { kind: "local"; step: "fix"; findings: string[]; commit: string }
  // What the final check needs next.
  | { kind: "check" | "send" | "merge"; pull: Pull }
  | ({ kind: "note"; event: CheckEvent } & Blockable)
  // It is ready, and nothing changed.
  | { kind: "same" }
  // The owner merged or closed the pull request, so nothing is left to do.
  | { kind: "over"; step: StepId; reason: string };

// With what the steps ended with, once they did.
type Decided = { decision: Decision; result?: Result };

// Since when this step waits for a place, and what held it back.
const queueAt = ({ state }: Pick<Run, "state">, step: StepId) =>
  state.kind === "waiting" && state.step === step ? state.queue : undefined;

function withTime(next: Next): RunState {
  if (next.kind === "ready") return { ...next, at: new Date().toISOString() };
  const { blocked: _, launch: __, onlyYou: ___, ...state } = next;
  return state.kind === "waiting"
    ? state
    : { ...state, at: new Date().toISOString() };
}

const branches = "refs/heads/";

const noWork =
  "The agent has no work to send. Read its answer, or open the pull request.";

// For work that stays on this Mac.
const noWorkHere = "The agent has no work to finish. Read its answer.";

const restoredHere =
  "Ducky was restored from a copy, so it starts nothing more for this task by itself. Look at its agents, then choose Resume.";

const goneFrom = (tool: string) => `Its agent is no longer in ${tool}.`;

const outcome = ({ inText, unresolved }: Found, reviews: Review[]) => ({
  kind: "ready" as const,
  // Without a thread, zero would say that the review found nothing.
  open: inText && !unresolved ? undefined : unresolved,
  note:
    [
      inText &&
        "A review has findings in its text. Read them on the pull request.",
      ...unposted(reviews),
    ]
      .filter(Boolean)
      .join(" ") || undefined,
});

// Where to read the reviews that are not on the code service.
const unposted = (reviews: Review[]) =>
  reviews
    .filter((r) => !r.posts)
    .map((r) => `The review of ${r.name} is in the answer of its agent.`);

const listed = (files: string[]) => {
  const more = files.length - 3;
  const names = files.slice(0, 3).join(", ");
  return more > 0
    ? `${names} and ${more} other ${more === 1 ? "file" : "files"}`
    : names;
};

// Whether the latest fix of conflicts goes on, or failed. Undefined once it is over.
function fixing(
  run: Run,
  { head, base }: Fix,
  turn: Turn,
  pull: Pull,
): Next | undefined {
  const step = "conflicts";
  const pushed = pull.head !== head;
  // What it pushed says more than how it ended. After the owner resumed the workflow,
  // somebody else can have solved them.
  const past =
    turn.kind === "unsure" ||
    (turn.kind === "lost" &&
      (turn.gone ||
        (!!run.resumed &&
          !turn.hidden &&
          (pushed || pull.conflicts === false))));
  const held = !past && pending(run, step, turn);
  if (held) return held;
  const rested = !("rested" in turn) || turn.rested;
  if (pull.conflicts === false && (pushed || rested)) return;
  if (!rested) return wait(step);
  if (pull.conflicts === undefined) return still(run, step, undecided);
  if (!pushed)
    return blockedAt(
      step,
      turn,
      stop(
        step,
        "The conflicts are still there, and the agent pushed nothing. Read its answer.",
      ),
    );
  if (!pull.base) return still(run, step, noCode);
  if (pull.base === base)
    return blockedAt(
      step,
      turn,
      stop(step, "The conflicts are still there after the fix."),
    );
}

// What the conflicts of a pull request change, when its review can start or when its
// task is ready. Undefined when there is nothing to solve.
function solve(
  run: Run,
  { byHand, fixes = [], turns }: Facts,
  pull: Pull,
): Decision | undefined {
  const step = "conflicts";
  const ready = run.state.kind === "ready";
  if (pull.draft || pull.intoDefault === false || pull.conflicts === false)
    return;
  if (pull.conflicts === undefined)
    return ready
      ? { kind: "same" }
      : wait("step" in run.state ? run.state.step : step, undecided);
  if (byHand === "working")
    return ready
      ? { kind: "same" }
      : wait(step, "The agent that you asked to fix them is working.");
  const { code } = turns;
  // Either of them may still work on the branch.
  const hidden =
    typeof byHand === "object"
      ? byHand
      : code.kind === "lost" && !code.gone
        ? code.hidden
        : undefined;
  if (hidden)
    return ready
      ? { kind: "same" }
      : withoutProject(run, step, hidden.kind, hidden.reason);
  if (byHand)
    return stop(
      step,
      "The conflicts are still there after the fix that you started.",
    );
  if (!pull.base) return wait(step, noCode);
  if (fixes.some((f) => f.head === pull.head && f.base === pull.base))
    return stop(step, "Ducky already tried to solve these conflicts.");
  const { length } = run.next.conflicts!.requestIds;
  if (fixes.length >= length)
    return stop(
      step,
      length < conflictLimit
        ? "Ducky was restored from a copy, so it cannot tell if it already asked for this fix."
        : `Ducky already started ${conflictLimit} fixes of conflicts for this pull request.`,
    );
  if (code.kind === "working") return wait(step, authorWorks(code));
  if (run.unsure?.includes(step)) return stop(step, restoredReason([step]));
  return { kind: "start", step, pull, findings: [] };
}

const endOfSteps = ({ kind: _, ...result }: Ready): Result => result;

// What the final check changes about a task whose other steps ended.
function finish(
  run: Run,
  { final, here, local, now, turns }: Facts,
  pull: Pull,
  ready: Decision,
): { decision: Decision; working?: true } {
  const step = "final";
  const last = lastCheck(run);
  const next = decideFinal(run, {
    ...{ now, ...final! },
    ...(here && { stays: true }),
    newer: !!last && !!local && isNewer(local.findings, last.at),
    ...{ code: turns.code, turn: turns.final },
    pull: { ...pull, head: pull.head! },
  });
  switch (next.kind) {
    case "ready":
      return { decision: ready };
    case "note": {
      const { blocked, ...note } = next;
      return { decision: blocked ? { ...note, blocked: step } : note };
    }
    case "stop":
      return { decision: stop(step, next.reason) };
    case "wait":
      return {
        decision: next.hidden
          ? withoutProject(run, step, next.hidden.kind, next.hidden.reason)
          : {
              ...wait(step, next.note, next.you),
              ...(next.ci && { ci: true }),
            },
        working: next.agent,
      };
    default:
      return {
        decision: run.unsure?.includes(step)
          ? stop(step, restoredReason([step]))
          : { ...next, pull },
      };
  }
}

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
        facts.resumed ?? 0,
      ) >
      planDays * 86_400_000
  )
    return only(stop(at, `${planDays} days have passed.`));
  if (project) {
    const { kind, reason } = project;
    if (ready && kind !== "silent") return only({ kind: "same" });
    return only(
      kind === "gone"
        ? stop(at, reason)
        : withoutProject(run, at, kind, reason),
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
  // Another review of this task can find more after the others.
  const more =
    !!facts.local &&
    !isAtWork(turns.final) &&
    unsentIn(run, facts.local.findings).length > 0;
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
        ? stop(decision.step, restoredHere)
        : decision,
    result: reached,
  };
}

// The steps in their order, up to a task that is ready.
function follow(run: Run, facts: Facts): Decision {
  const { next, state } = run;
  const { changes, findings, reviewed, reviews, turns } = facts;
  const at = "step" in state ? state.step : "code";
  const pull = facts.pull === "unread" ? undefined : facts.pull;
  // No late reviewer started yet, and the others ended.
  if (run.late && !reviewed) {
    return (
      beforeLate(run, facts) ??
      (pull
        ? { kind: "start", step: "review", pull, findings: [] }
        : wait("review", noCode))
    );
  }
  if (turns.fix.kind !== "none" && !(run.late && facts.fixAsked)) {
    const held = pending(run, "fix", turns.fix);
    if (held) return held;
    if (turns.fix.kind === "done" && !turns.fix.rested) return wait("fix");
    if (!findings || findings === "unread") return wait("fix", noCode);
    return { ...outcome(findings, reviews), fixed: true };
  }

  if (reviews.some(isStarted)) {
    // The state can be older than the start, after a crash.
    const step = at === "fix" ? at : "review";
    const moved = stop(
      step,
      reviewed
        ? "The pull request has new commits since the review started."
        : "Ducky cannot tell which commit the review that you started is about.",
    );
    if (pull && pull.head !== reviewed) return moved;
    const held = reviewing(run, reviews.filter(isStarted));
    if (held?.kind === "stopped") return held;
    if (!reviews.every(isStarted))
      return pull
        ? { kind: "start", step: "review", pull, findings: [] }
        : wait(step, noCode);
    if (held) return held;
    if (changes === "unread")
      return still(
        run,
        step,
        "Ducky cannot read the worktree of the pull request.",
      );
    if (changes?.length)
      // The author can work there again, and then the changes can be its own.
      return turns.code.kind === "working"
        ? wait(step, authorWorks(turns.code))
        : stop(
            step,
            [
              "The worktree of the pull request changed since the reviews started, so nothing was sent to the author.",
              ...changes,
            ].join(" "),
          );
    const posting = reviews.filter((r) => r.posts);
    if (!posting.length)
      return { kind: "ready", note: unposted(reviews).join(" ") };
    if (!pull || !findings || findings === "unread") return wait(step, noCode);
    if (findings.head !== reviewed) return moved;
    const { open } = findings;
    // The code service can show a new comment late. With several reviewers, those of one
    // do not say that the others arrived.
    if (
      (!open.length || posting.length > 1) &&
      posting.some(({ turn }) => turn.kind === "done" && !turn.rested)
    )
      return wait("review");
    // Ducky cannot tell if that review was asked to post its findings.
    if (facts.reviewedByHand && !findings.unresolved && !findings.inText)
      return {
        kind: "ready",
        note: [
          `The review that you started has no open finding on ${codeName()}. Read the answer of its agent.`,
          ...unposted(reviews),
        ].join(" "),
      };
    // The approved fix can start only once.
    if (run.late && facts.fixAsked)
      return { ...outcome(findings, reviews), fixed: true };
    if (
      !open.length ||
      !next.fix ||
      facts.fixAsked ||
      // The owner can have sent them after the others ended.
      (run.late && findings.answered)
    )
      return outcome(findings, reviews);
    // Only a fix that Ducky does not remember can have done it.
    if (findings.answered)
      return stop("fix", "An agent already answered the findings.");
    if (!next.fix.bot && turns.code.kind === "working")
      return wait("fix", "The agent that wrote the code is working.");
    return { kind: "start", step: "fix", pull, findings: open };
  }

  // The message goes to the agent that wrote the code.
  const asked = turns.open.kind !== "none";
  const code = asked ? turns.open : turns.code;
  const step = pull
    ? next.review
      ? "review"
      : "open"
    : asked || at === "open"
      ? "open"
      : "code";
  // With its pull request open, how it ended says nothing more. Its owner can have
  // opened it since the stop.
  const past =
    code.kind === "unsure" ||
    (code.kind === "lost" && (code.gone || (!!run.resumed && !code.hidden)));
  const held =
    !(pull && past) && pending(run, step, code, asked ? "open" : "code");
  if (held) return held;
  if (!pull) {
    // Its agent opens the pull request itself, and the code service can show it late.
    // Without this wait, Ducky would ask for another one.
    if (opensItself(run) && !asked && "rested" in code && !code.rested)
      return wait("open");
    if (!next.open || asked) {
      // The code service can show a new pull request late. While the owner is asked,
      // nothing happened since.
      if (
        at === "open" &&
        !("you" in state) &&
        !("rested" in code && code.rested)
      )
        return wait("open");
      if (!asked) {
        if (facts.work !== "none") return wait("open", "Choose Open PR.", true);
        // It can have opened the pull request itself.
        return "rested" in code && code.rested
          ? blockedAt("code", code, wait("open", noWork, true))
          : wait("open");
      }
      const next = wait(
        "open",
        "The agent opened no pull request. Read its answer.",
        true,
      );
      return "rested" in code && code.rested
        ? blockedAt("open", code, next)
        : next;
    }
    return { kind: "start", step: "open" };
  }
  if (pull.draft)
    return wait(
      "open",
      `#${pull.number} is a draft. Mark it ready for review.`,
      true,
    );
  return next.review
    ? { kind: "start", step: "review", pull, findings: [] }
    : { kind: "ready" };
}

// What the run remembers of a reviewer. It stays when its tool does not answer, or no
// longer has the agent.
function reviewedAs(turn: Turn, before: Reviewed | undefined, at?: string) {
  // Its tool shows nothing of the project now, so it can still work.
  if (turn.kind === "lost" && turn.hidden) return before;
  const end =
    turn.kind === "done"
      ? "done"
      : turn.kind === "lost"
        ? "failed"
        : turn.kind === "unsure" && turn.rested
          ? "unsure"
          : undefined;
  if (before && (before.end === end || before.end === "done")) return before;
  if (end) return { end, at } satisfies Reviewed;
  return "unread" in turn ? before : undefined;
}

// What starts something: a workflow, or a task that ends without a pull request.
export type Holder = Pick<Run, "id" | "projectId" | "state"> & {
  // Whether it still wants this start. Absent for a workflow, whose record says it.
  goesOn?: () => boolean;
};

// What a workflow starts, and what only that start knows.
export type Starting = {
  step: StepId;
  requestId: string;
  orchestrator: OrchestratorId;
  // The agent that gets a message, instead of a new agent. With `talk`, it is the
  // conversation of the task, which does not mind who else works.
  agentId?: string;
  talk?: true;
  launcher: Launcher;
  // Absent for a blocked agent, whose start reads nothing from the code service.
  readsCode?: true;
  // It shares the worktree of its design, whose branch exists already.
  placed?: true;
  // Whether what it belongs to still goes on, when that is not a workflow.
  live?(): boolean;
  // What the task says while it waits.
  hold(note: string): Waiting;
  // Why it must not start now. Read again just before it does.
  off(sourceId: string): string | undefined;
  wasStarted(): boolean;
  begin(
    gate: () => string | undefined,
  ): Promise<{ status: number; body: object | { error: string } }>;
};

// A tool can report an agent at rest just before it records how the turn ended.
const settling = 60_000;

// How long the facts can be trusted. The Mac can also sleep before the start.
const fresh = 60_000;

export function createWorkflows(
  services: Services,
  stores: Stores,
  slots: Slots,
  linkedAgents: Agents["linkedAgents"],
  directory: Directory,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  // What the pages share.
  overview: () => Promise<Snapshot>,
  // Where an agent on this Mac reaches Ducky.
  address: () => string,
  // Ducky merged a pull request by itself.
  merged: () => void,
  talks: Talks,
  lastSeen: Parameters<typeof createCompletions>[2]["lastSeen"],
  designers: Pick<DesignEngine, "follow" | "isWritten" | "leave">,
) {
  const { bots, checks, designs, merges, plans, projects } = stores;
  const { workflows } = stores;

  const reviewerOf = ({
    bot,
    comments,
  }: Pick<ApprovedLaunch, "bot" | "comments">) => ({
    name: bots.list().find((b) => b.id === bot?.id)?.name ?? "A reviewer",
    posts: !!comments,
  });

  // When the default branch or the limit of the code service last held back each
  // workflow. That time does not count as a wait that lasts too long.
  const heldAt = new Map<string, number>();

  const unchecked = () => unanswered(services);

  // The launch of each fix of conflicts, in their order.
  const fixesOf = ({ next }: Run) =>
    (next.conflicts?.requestIds ?? []).flatMap(
      (id) => projects.assignment(id) ?? [],
    );

  // Whether an agent of the owner solves the conflicts, or tried it on this commit.
  function byHand(
    { url, number, head }: Pull,
    catalog: Catalog,
  ): Facts["byHand"] {
    const work = {
      agents: catalog.agents,
      assignments: projects.allAssignments(),
      projects: projects.list(),
      errors: toolErrors(catalog),
    };
    const launches = launchesOn(
      { url, number },
      ["conflict-fixer"],
      work,
    ).filter((a) => !a.workflow && a.status !== "failed");
    // Its agent is missing because its tool hides the project.
    for (const a of launches) {
      const hidden =
        !a.ended && !agentOf(a, work) && hiddenIn(projects, catalog, a);
      if (hidden) return hidden;
    }
    if (launches.some((a) => !hasRested(endOf(a, work)))) return "working";
    if (launches.some((a) => a.revision === head)) return "ended";
  }

  async function turnOf(
    record: Assignment | undefined,
    catalog: Catalog,
    // Whether it was seen to end well.
    before?: boolean,
  ): Promise<Turn> {
    if (!record) return { kind: "none" };
    const { agentId, createdAt, existingAgentId, orchestrator } = record;
    const tool = orchestratorNames[orchestrator];
    const working = (note?: string): Turn => ({ kind: "working", note });
    const lost = (reason: string): Turn => ({ kind: "lost", reason });
    const gone: Turn = {
      ...{ kind: "lost", gone: true },
      reason: goneFrom(tool),
    };
    const unconfirmed = lost(
      `The start was not confirmed, so Ducky does not try again. Check ${tool}.`,
    );
    if (silent(catalog, orchestrator))
      return {
        ...{ kind: "working", unread: true },
        note: `Ducky cannot check ${tool}.`,
      };
    const id = agentId ?? existingAgentId;
    const agent = id && catalog.agents.find((a) => a.id === id);
    if (!agent) {
      if (id && before) return { kind: "done", rested: true };
      const hidden = hiddenIn(projects, catalog, record);
      if (hidden)
        return {
          ...{ kind: "lost", reason: hidden.reason, hidden },
          ...(record.ended && { gone: true }),
        };
      return justLaunched(record) ? working() : id ? gone : unconfirmed;
    }
    const { status, updatedAt } = agent;
    if (status === "running") return working();
    if (status === "waiting") return waitsWith(orchestrator, agent);
    if (existingAgentId && updatedAt === record.previousUpdate)
      return justLaunched(record) ? working() : unconfirmed;
    // It can be at rest for a moment before it reads a message, also after a failure.
    if (existingAgentId && Date.now() - Date.parse(createdAt) < settling)
      return working();
    if (status === "failed")
      return { kind: "lost", reason: "The agent failed.", failed: true };
    const end = Math.max(Date.parse(createdAt), Date.parse(updatedAt));
    const rested = hasRested(end);
    const completed = await services.orchestrators
      .find((o) => o.id === orchestrator)!
      .completed(id)
      .catch(() => null);
    if (completed === null)
      return {
        kind: "unsure",
        rested,
        note: `${tool} cannot tell if the agent finished or was stopped.`,
      };
    if (completed) return { kind: "done", rested };
    return Date.now() - end < settling
      ? working()
      : lost(
          "The agent was stopped, or its tool has no record that it finished.",
        );
  }

  // Once for each list of agents, because each question to the tool starts its CLI.
  function waitsWith(
    id: OrchestratorId,
    agent: Catalog["agents"][number],
  ): Promise<Turn> {
    const known = waiting.get(agent) ?? readWaiting(id, agent.id);
    waiting.set(agent, known);
    return known;
  }

  const waiting = new WeakMap<Catalog["agents"][number], Promise<Turn>>();

  // What an agent waits for inside its turn, as its tool says it. Ducky never guesses: what the
  // tool cannot tell, or cannot answer, stays with the owner.
  async function readWaiting(
    id: OrchestratorId,
    agentId: string,
  ): Promise<Turn> {
    const tool = services.orchestrators.find((o) => o.id === id)!;
    const name = orchestratorNames[id];
    const working = (note: string) => ({ kind: "working" as const, note });
    if (!tool.asking)
      return working(
        `The agent waits for an answer or a permission, and ${name} does not say which. Answer it in ${name}.`,
      );
    try {
      const asks = await tool.asking(agentId);
      if (!asks)
        return working(
          `The agent waits for a permission. Answer it in ${name}.`,
        );
      const note = `The agent has a question. Answer it in ${name}.`;
      return asks === "unreadable" ? working(note) : { ...working(note), asks };
    } catch {
      return {
        ...working(
          `Ducky could not read what the agent waits for. Answer it in ${name}.`,
        ),
        unread: true,
      };
    }
  }

  // The reviews and the fix that the owner started since the workflow stopped stand for
  // the steps, so that Ducky starts neither again. The reviewers that finished, or that
  // still work on the same commit, stay. So do those that the owner started anyway.
  async function addOwnSteps(
    facts: Facts,
    pull: Pull,
    reviewed: Assignment[],
    fix: Assignment | undefined,
    { late, resumed: since, skipped }: Run,
    catalog: Catalog,
  ) {
    const anyway = late ?? skipped?.anyway ?? [];
    const work = {
      ...{ agents: catalog.agents, errors: {} },
      assignments: projects.allAssignments(),
      projects: projects.list(),
    };
    // The latest first.
    const own = (profiles: ProfileId[], ...after: (string | undefined)[]) =>
      launchesOn(pull, profiles, work).filter(
        (a) =>
          !a.workflow &&
          a.status !== "failed" &&
          after.every(
            (time) => !time || Date.parse(a.createdAt) > Date.parse(time),
          ),
      );
    const turn = async (record: Assignment): Promise<Turn> => {
      const found = await turnOf(record, catalog);
      // The owner can archive it, and the code service has what it did.
      return (found.kind === "lost" && found.gone) ||
        (found.kind === "unsure" && found.rested)
        ? { kind: "done", rested: true }
        : found;
    };
    // Of the others: a review of the owner that came after them counts, also when one that
    // was started anyway came later.
    const lastReview = reviewed
      .filter((r) => late || !anyway.includes(r.requestId))
      .map((r) => r.createdAt)
      .sort((a, b) => Date.parse(a) - Date.parse(b))
      .at(-1);
    const { uses } = triggers.find((t) => t.id === "review")!;
    const [reviewing, ...others] = own(uses, since, lastReview);
    if (reviewing) {
      const { revision } = reviewing;
      const stays = ({ requestId, turn }: Review) =>
        (turn.kind === "none" && anyway.includes(requestId!)) ||
        (reviewed.find((r) => r.requestId === requestId)?.revision ===
          revision &&
          (turn.kind === "done" ||
            turn.kind === "working" ||
            (turn.kind === "unsure" && !turn.rested) ||
            (turn.kind === "lost" && !!turn.hidden && !turn.gone)));
      const byOwner = async (record: Assignment): Promise<Review> => ({
        ...{ name: "The review that you started", posts: true },
        turn: await turn(record),
      });
      const [last, ...before] = await Promise.all(
        [reviewing, ...others.filter((a) => a.revision === revision)].map(
          byOwner,
        ),
      );
      facts.reviews = [
        ...facts.reviews.filter(stays),
        // An earlier one matters only while it works.
        ...before.filter((r) => r.turn.kind === "working"),
        last,
      ];
      facts.reviewed = revision;
      facts.reviewedByHand = true;
      // A fix that came after it is about its findings.
      if (fix && Date.parse(fix.createdAt) < Date.parse(reviewing.createdAt)) {
        facts.turns.fix = { kind: "none" };
        facts.fixAsked = true;
      }
    }
    const reviewedAt = reviewing?.createdAt ?? lastReview;
    const [mending] = own(
      ["findings-fixer", "review-fixer"],
      ...[since, reviewedAt, fix?.createdAt],
    );
    if (mending) {
      facts.turns.fix = await turn(mending);
      facts.fixAsked = undefined;
    }
  }

  // The local branches that can be the one of the launch. Without any, the name that
  // Ducky asked for.
  async function branchesFor(
    { id }: Run,
    sourceId: string,
    // Every branch of the folder, when the caller has them.
    all?: string[],
  ): Promise<string[]> {
    const asked = launchBranch(id);
    const found =
      all?.filter((branch) => isNumbered(asked, branch)) ??
      (await services.git.branchesOf(sourceId, asked));
    if (found.length > 1) return found;
    const [branch = asked] = found;
    const place = projects.assignment(id)?.workspaceId;
    if (branch === asked || !place) return [branch];
    const tree = (await services.git.worktrees(sourceId)).get(place);
    // The agent is on another branch, so somebody else made this one.
    return [tree?.branch && tree.branch !== branch ? asked : branch];
  }

  // Only the branch of this workflow leads to its pull request. Without a branch, only a
  // pull request that is already known is read.
  async function readPull(
    run: Run,
    repository: string,
    branch: string | undefined,
  ): Promise<Pull | undefined> {
    const { id, pull, checks } = run;
    let known = pull;
    if (!known) {
      if (!branch) return;
      let problem: unknown;
      const found = await services
        // Its agent can open one just after an answer without any.
        .readOutcomes(
          repository,
          [branch],
          opensItself(run) ? "fresh" : (error) => (problem = error),
        )
        .get(branch)!;
      if (problem) throw problem;
      const last =
        found.find((p) => p.state === "OPEN") ??
        found.toSorted((a, b) => b.number - a.number).at(0);
      if (!last || last.state !== "OPEN") return last;
      known = last;
    }
    const { number, url } = known;
    const pr = await services.readOpenPR(repository, number);
    if (!pr) {
      const state = await services.readPRState(url);
      if (state === "OPEN") throw Error("Incomplete answer");
      // Only a check has to know which commit was merged.
      const head =
        state === "MERGED" && checks
          ? (await services.readMergeFacts(repository, number)).head
          : undefined;
      return { number, url, state, head };
    }
    if (
      !isLaunchBranch(id, pr.branch) ||
      pr.isCrossRepository !== false ||
      !pr.headRefOid
    )
      throw Error("Another pull request");
    return {
      ...{ number, url, state: "OPEN", head: pr.headRefOid, draft: pr.draft },
      ...{ branch: pr.branch, conflicts: pr.conflicts },
      ...{ base: pr.baseRefOid, into: pr.baseRefName, ci: pr.ci },
      intoDefault: pr.intoDefault,
    };
  }

  // The reviewers only read, and nothing but their prompt says so. The author would take
  // what they left for its own work.
  async function changesOf(
    { resumed }: Run,
    sourceId: string,
    { branch }: Pull,
    revision: string | undefined,
    reviewed: Assignment[],
  ): Promise<Facts["changes"]> {
    const shared = new Set(
      reviewed.flatMap((r) =>
        r.worktreeId && r.revision === revision ? r.worktreeId : [],
      ),
    );
    if (!shared.size) return;
    const read = async (path: string, trees: Worktrees) => {
      const tree = trees.get(path);
      if (!tree || !existsSync(path))
        // The owner knows since the stop, and nothing is left to compare.
        return resumed
          ? []
          : ["It is gone. Choose Resume to continue without it."];
      const files = await services.git.uncommittedFiles(path);
      const changes = [
        tree.branch !== branch &&
          (tree.branch
            ? `It is on the branch ${tree.branch}.`
            : "It is on no branch."),
        tree.head !== revision && "It is at another commit.",
        files.length && `It has uncommitted changes in ${listed(files)}.`,
      ].filter((change) => typeof change === "string");
      return changes.length
        ? [...changes, "Look at it and undo this, then choose Resume."]
        : [];
    };
    try {
      const trees = await services.git.worktrees(sourceId);
      const found = [...shared].map((path) => read(path, trees));
      return (await Promise.all(found)).flat();
    } catch {
      return "unread";
    }
  }

  // The agents that left work, and when each one last did something.
  const left = new Map<string, string>();

  // Whether its first agent left something that a pull request could have.
  async function workOf(
    { id, next }: Run,
    sourceId: string,
    { agents }: Catalog,
  ): Promise<Facts["work"]> {
    const { git } = services;
    const { agentId, workspaceId: path } = projects.assignment(id) ?? {};
    // Only the owner can act now, so Git is not asked at each check.
    const at = agents.find((a) => a.id === agentId)?.updatedAt;
    if (at && left.get(id) === at) return "some";
    try {
      const tree = path && (await git.worktrees(sourceId)).get(path);
      if (!tree) return "unread";
      const found = await Promise.all([
        git.uncommitted(path),
        next.local?.stays
          ? countHere(git, sourceId, tree.head)
          : git.beyondOrigin(path, tree.head),
      ]);
      if (!found.some(Boolean)) return "none";
      if (at) left.set(id, at);
      return "some";
    } catch {
      return "unread";
    }
  }

  // The last agent that the final check started.
  function finalLaunch(run: Run) {
    const last = lastCheck(run);
    const state = last && checkState(last);
    const id = state?.kind === "sent" ? state.requestId : last?.requestId;
    return id ? projects.assignment(id) : undefined;
  }

  // Whether Ducky merges after the answer of this check. The owner can change it at any
  // time.
  const merging = (run: Run, sourceId: string) => {
    const at = lastCheck(run)?.answer?.at;
    if (!at || run.next.final?.byYou) return false;
    return mergesFor(sourceId, at);
  };

  // Whether an agent works on the branch, whoever started it.
  const fixing = (pull: { number: number; url: string }, catalog: Catalog) =>
    isBeingFixed(pull, {
      ...{ agents: catalog.agents, errors: toolErrors(catalog) },
      ...{ projects: projects.list(), assignments: projects.allAssignments() },
    });

  // The last answer of the agents that were asked for a commit. The owner can be asked for
  // days, and nothing changes while its agent does nothing.
  const said = new Map<string, { at: string; text?: string }>();

  // What became of the agent that the owner asked for the pull request with Open PR, after
  // the last message about the findings. It can be another one of the same worktree.
  async function openingByHand(
    { local, next }: Run,
    code: Assignment | undefined,
    catalog: Catalog,
  ): Promise<Turn | undefined> {
    if (!code) return;
    const since = Date.parse(local?.sends?.at(-1)?.at ?? code.createdAt);
    const own = [next.local?.requestId, next.open?.requestId];
    for (const sent of projects.lastPublications().reverse()) {
      if (own.includes(sent.requestId) || Date.parse(sent.createdAt) <= since)
        continue;
      const agent = catalog.agents.find((a) => a.id === sent.agentId);
      if (agent && agent.workspace?.id === code.workspaceId)
        return turnOf(
          { ...askedIn(code, sent), orchestrator: agent.orchestrator },
          catalog,
        );
    }
  }

  // What only a review in Ducky needs, and only once it does.
  async function localFacts(
    run: Run,
    facts: Facts,
    { repository, sourceId }: DuckyProject,
    catalog: Catalog,
  ): Promise<LocalFacts> {
    const { git } = services;
    const { late, local, next, result } = run;
    const { branch, reviewed, turns } = facts;
    const code = projects.assignment(run.id);
    const findings = stores.local.findings(run.id);
    const found: LocalFacts = { findings };
    const pull = facts.pull as Exclude<Facts["pull"], "unread">;
    const { stays } = next.local!;
    if (stays) found.stays = true;
    if (pull && pull.state !== "OPEN") return found;
    const place = { git, sourceId, path: code?.workspaceId, branch };
    const agent = catalog.agents.find((a) => a.id === code?.agentId);
    // It was seen to end well, so its turn does not say it.
    if (
      code &&
      !agent &&
      hasEnded(turns.code) &&
      !hiddenIn(projects, catalog, code)
    )
      found.gone = goneFrom(orchestratorNames[code.orchestrator]);
    const isAsked = hasEnded(turns.commit!);
    const isLate = !!local?.commit && !!late && !reviewed;
    if (isLate || (!local?.commit && (isAsked || pull)))
      found.ready = await readReady(place, {
        ...{ isLate, pull, stays },
        answer:
          isAsked && agent
            ? async () => {
                const known = said.get(agent.id);
                if (known?.at === agent.updatedAt) return known.text;
                const { text } = await services.orchestrators
                  .find((o) => o.id === agent.orchestrator)!
                  .answer(agent.id);
                said.set(agent.id, { at: agent.updatedAt, text });
                return text;
              }
            : undefined,
      });
    const works = [turns.fix, ...facts.reviews.map((r) => r.turn)];
    if (
      !local?.commit ||
      works.some(isAtWork) ||
      !facts.reviews.every(isStarted)
    )
      return found;
    const unsent = unsentIn(run, findings);
    const last = local.sends?.at(-1);
    if (!pull && !stays)
      found.opening = await openingByHand(run, code, catalog);
    if (
      unsent.length ||
      (last && turns.fix.kind === "none") ||
      (stays && !result) ||
      // While the owner is asked, nothing changes what Ducky does.
      (!pull && next.open && turns.open.kind === "none")
    )
      found.tree = await readTree(place, run, pull);
    if (pull && !result && !unsent.length)
      found.behind = await isBehind(
        ...([place, run, findings, pull.head!] as const),
        async (commit) =>
          (
            await services.readBranch(
              ...([repository, pull.branch!, commit, "fresh"] as const),
            )
          ).pushed,
      );
    return found;
  }

  // The branches of the agents in a folder without a code service, and the commits of its
  // default branch.
  async function readFolder(sourceId: string) {
    const { git } = services;
    const [refs, main] = await Promise.all([
      git.refs(sourceId, [branches + launchBranch("")]),
      branchHere(git, sourceId),
    ]);
    return {
      commits: main?.commits ?? [],
      heads: new Map(
        [...refs].map(([ref, { commit }]) => [
          ref.slice(branches.length),
          commit,
        ]),
      ),
    };
  }

  // Whether a default branch has a commit. The key holds the commits of both, so the answer
  // never changes.
  const isIn = byKey(
    async (key) => {
      const [root, head, commits] = JSON.parse(key) as [
        string,
        string,
        string[],
      ];
      return !(await countBeyondAll(services.git, root, head, commits));
    },
    Infinity,
    undefined,
    1024,
  );

  // The last commit of work that stays on this Mac. Once its branch is gone, the last one
  // that Ducky saw.
  async function readHere(
    run: Run,
    sourceId: string,
    branch: string,
    { commits, heads }: Awaited<ReturnType<typeof readFolder>>,
  ): Promise<Exclude<Facts["here"], "unread">> {
    const { base, commit, end } = run.local!;
    const head =
      heads.get(branch) ?? end?.commit ?? lastCheck(run)?.head ?? commit!;
    return {
      pull: {
        ...{ number: 0, url: "", state: "OPEN", branch, head, into: base },
        ...{ conflicts: false, draft: false },
      },
      merged:
        commits.length > 0 &&
        (await isIn(JSON.stringify([sourceId, head, commits]))),
    };
  }

  // Undefined for other work, and before its first commit.
  async function hereOf(run: Run, branch?: string): Promise<Facts["here"]> {
    const project = projects.list().find((p) => p.id === run.projectId);
    if (!project || !run.next.local?.stays || !run.local?.commit || !branch)
      return;
    const { sourceId } = project;
    return readFolder(sourceId)
      .then((folder) => readHere(run, sourceId, branch, folder))
      .catch(() => "unread");
  }

  // What the owner finds at the end of such work.
  async function noteEnd(
    run: Run,
    sourceId: string,
    { branch = "", head = "" }: Pull,
  ) {
    if (run.local!.end?.commit === head) return;
    const { git } = services;
    const fork = await forkHere(git, sourceId, head);
    const files = await git.statusSince(
      sourceId,
      fork?.beyond ? fork.start : run.local!.start!,
      head,
    );
    const path = projects.assignment(run.id)?.workspaceId;
    workflows.change(run.id, {
      local: {
        ...workflows.run(run.id)!.local,
        end: {
          ...{ branch, commit: head, count: files.length },
          path: path && existsSync(path) ? path : undefined,
          files: files.slice(0, shownFiles).map((f) => f.path),
        },
      },
    });
  }

  // The owner wrote this task in Ducky, so nothing else completes it.
  const endTask = ({ taskId }: Run) => {
    if (taskId && isWritten(taskId)) stores.written.finish(taskId);
  };

  // The end of work that stays on this Mac. A second one changes nothing.
  function endHere(
    { id, local, next, state }: Run,
    by: NonNullable<LocalWork["done"]>["by"],
  ) {
    if (!next.local?.stays)
      return refuse(409, "The end of this task is its pull request.");
    const run = workflows.run(id)!;
    if (local?.done) return ok();
    const step = "step" in state ? state.step : next.final ? "final" : "commit";
    workflows.change(id, {
      state: withTime(stop(step, endedAs[by])),
      local: { ...local, done: { at: new Date().toISOString(), by } },
      ...{ dismissed: true, seen: undefined },
    });
    endTask(run);
    return ok();
  }

  async function readFacts(run: Run, catalog: Catalog): Promise<Facts> {
    const { next, result, settled = 0 } = run;
    const none: Turn = { kind: "none" };
    const linked = projects.list().find((p) => p.id === run.projectId);
    const now = Date.now();
    const facts: Facts = {
      now,
      resumed:
        linked &&
        (pausedReason(linked, "code", "tasks") ? now : resumedAt(linked)),
      turns: {
        ...{ code: none, open: none, fix: none, final: none, conflicts: none },
      },
      reviews: [],
    };
    const { turns } = facts;
    const access = accessTo(projects, catalog, run.projectId);
    if (access.kind !== "ready") return { ...facts, project: access };
    const { project } = access;
    const of = (step?: { requestId: string }) =>
      step && projects.assignment(step.requestId);
    const reviewers = reviewersOfRun(run);
    const turn = (step: StepId, record?: Assignment) =>
      turnOf(record, catalog, run.done?.includes(step));
    // Older runs had only one reviewer.
    const wasReviewed = (requestId: string) =>
      run.done?.includes("review") || run.reviews?.[requestId]?.end === "done";
    // The last message to a reviewer that was blocked, once it went out.
    const repliedTo = (launch: string) => {
      const sent = run.blocks
        ?.filter((b) => b.step === "review" && b.launch === launch)
        .flatMap((b) => b.events)
        .findLast((e) => e.kind === "sent");
      return sent && projects.assignment(sent.requestId) && sent.requestId;
    };
    // After a new version of its design, what its agent does then is the turn of the code.
    const code = goOf(stores, run) ?? projects.assignment(run.id);
    [turns.code, turns.open, turns.fix, facts.reviews] = await Promise.all([
      turn("code", code),
      turn("open", openingOf(run, projects)),
      next.local
        ? turnOf(of(run.local?.sends?.at(-1)), catalog)
        : turn("fix", of(next.fix)),
      Promise.all(
        reviewers.map(async ({ requestId, ...reviewer }) => ({
          ...{ ...reviewerOf(reviewer), requestId },
          // What it does after an answer is its turn.
          turn: await turnOf(
            projects.assignment(repliedTo(requestId) ?? requestId),
            catalog,
            wasReviewed(requestId),
          ),
        })),
      ),
    ]);
    if (next.local)
      turns.commit = await turn("commit", committingOf(run, projects));
    const fixes = fixesOf(run);
    facts.fixes = fixes.map((f) => ({
      head: f.revision,
      base: f.baseRevision,
    }));
    if (fixes.length > settled)
      turns.conflicts = await turnOf(fixes.at(-1), catalog);
    // What its agent does after an answer is the turn of the step.
    const block = run.blocks?.at(-1);
    const answered = block && blockState(block);
    const reply =
      answered?.kind === "sent" && block!.step !== "review"
        ? projects.assignment(answered.requestId)
        : undefined;
    const replied =
      reply &&
      // An answer from before that version says nothing about it.
      !(
        block!.step === "code" &&
        code?.existingAgentId &&
        Date.parse(code.createdAt) > Date.parse(reply.createdAt)
      )
        ? await turnOf(reply, catalog)
        : undefined;
    if (replied && block!.step !== "review" && block!.step !== "final")
      turns[block!.step] = replied;
    if (turns.code.kind === "none")
      turns.code = { kind: "lost", reason: "Its agent was never started." };
    const { repository } = project;
    if (next.local) {
      const sent = sentTo(run.id);
      facts.reviews = facts.reviews.map((r) => heard(r, sent));
    }
    const writer = turns.open.kind === "none" ? turns.code : turns.open;
    if (
      run.pull ||
      (turns.commit && turns.commit.kind !== "none") ||
      hasEnded(writer) ||
      // It can start again, on this branch.
      hasFailed(writer) ||
      (writer.kind === "lost" && (writer.gone || writer.hidden || run.resumed))
    ) {
      const names = await branchesFor(run, project.sourceId).catch(
        () => "unread" as const,
      );
      if (names === "unread" || names.length > 1) facts.unclear = names;
      else [facts.branch] = names;
      if (!next.local?.stays)
        facts.pull = await readPull(run, repository, facts.branch).catch(
          () => "unread" as const,
        );
      else facts.here = await hereOf(run, facts.branch);
    }
    const { pull } = facts;
    if (pull && pull !== "unread" && pull.branch) facts.branch = pull.branch;
    if (
      !next.open &&
      !next.local &&
      !pull &&
      turns.code.kind === "done" &&
      (run.again ||
        openBlock(run) ||
        !whyOwner(stores, run) ||
        !whyNotAgain(stores, run))
    )
      facts.work = await workOf(run, project.sourceId, catalog);
    const reviewed = reviewers.flatMap((r) => of(r) ?? []);
    facts.reviewed = reviewed.find((r) => r.revision)?.revision;
    if (
      next.conflicts &&
      pull &&
      pull !== "unread" &&
      (pull.conflicts || (run.resumed && pull.conflicts === undefined))
    )
      facts.byHand = byHand(pull, catalog);
    const { late } = run;
    if (late) {
      const fix = of(next.fix);
      const [first] = reviewed;
      facts.fixAsked =
        !!fix &&
        (!first || Date.parse(fix.createdAt) < Date.parse(first.createdAt));
      if (pull && pull !== "unread") facts.fixing = fixing(pull, catalog);
    }
    if (
      run.resumed &&
      !result &&
      // In Ducky, what a reviewer sent says that it reviewed.
      !next.local &&
      pull &&
      pull !== "unread" &&
      // A review from before cannot take the place of a late one.
      (!late || reviewed.length)
    )
      await addOwnSteps(facts, pull, reviewed, of(next.fix), run, catalog);
    // The others ended, whatever became of their agents since.
    if (late)
      facts.reviews.unshift(
        ...(next.review ?? [])
          .filter((r) => !late.includes(r.requestId) && of(r))
          .map((r) => ({
            ...reviewerOf(r),
            turn: { kind: "done" as const, rested: true },
          })),
      );
    const { here } = facts;
    const work = here && here !== "unread" ? here.pull : pull;
    if (next.final && work && work !== "unread" && work.state === "OPEN") {
      const launch = finalLaunch(run);
      const turn =
        replied && block!.step === "final"
          ? replied
          : await turnOf(launch, catalog);
      const inTalk =
        launch?.profile === "final-checker" && launch.existingAgentId;
      // Its answer ends the check. What the agent does there since is for the owner.
      turns.final =
        inTalk && lastCheck(run)?.answer
          ? { kind: "done", rested: true }
          : turn;
      facts.final = {
        // The time for CI begins once the commit can be checked.
        seenAt:
          run.seenHead?.commit === work.head && !work.draft && !work.conflicts
            ? Date.parse(run.seenHead!.at)
            : facts.now,
        merges: !here && merging(run, project.sourceId),
        mergedAt: merges.lastAt(repository),
        heldAt: Math.max(heldAt.get(run.id) ?? 0, resumedAt(project)),
        fixing: !here && fixing(work, catalog),
        again: !whyNotAgain(stores, run),
        unread: !!inTalk && talking.isUnread(launch, turns.final, catalog),
      };
    }
    if (next.local) {
      if (pull !== "unread")
        facts.local = await localFacts(run, facts, project, catalog);
      return facts;
    }
    if (result || !pull || pull === "unread" || pull.state !== "OPEN")
      return facts;
    const unfixed = turns.fix.kind === "none" || facts.fixAsked;
    const ended = unfixed
      ? facts.reviews.length && facts.reviews.every((r) => hasEnded(r.turn))
      : hasEnded(turns.fix);
    if (ended && unfixed && !facts.fixAsked)
      facts.changes = await changesOf(
        run,
        project.sourceId,
        pull,
        facts.reviewed,
        reviewed,
      );
    if (ended)
      facts.findings = await services
        // Never cached, because the next step starts on this answer.
        .readFindings(repository, pull.number, "", "fresh")
        .then(
          (found) => ({
            head: found.head,
            open: openThreads(found).map((t) => t.id),
            unresolved: unresolved(found),
            answered: openThreads(found).some((t) => t.answered),
            inText: !!found.inText?.includes(facts.reviewed ?? ""),
          }),
          () => "unread" as const,
        );
    return facts;
  }

  // Without the tools that its project does not use.
  function seenIn(projectId: string, catalog: Catalog) {
    const project = projects.list().find((p) => p.id === projectId);
    return project ? seenBy(project, catalog) : catalog;
  }

  const catalogAndAgents = async (listed: () => Promise<Catalog>) => {
    const catalog = await listed();
    return { catalog, ...(await linkedAgents(catalog)) };
  };

  // The launch or the message of a step is the only proof that it started.
  const wasStarted = (step: "open" | "commit" | LaterId, requestId: string) =>
    step === "open" || step === "commit"
      ? projects.publication(requestId)
      : projects.assignment(requestId);

  // The approved launches of a step that did not start yet. A fix of conflicts takes
  // its next ID.
  function approvedFor(
    run: Run,
    step: Exclude<LaterId, "final">,
  ): ApprovedLaunch[] {
    const { conflicts, fix } = run.next;
    if (step === "review")
      return reviewersOfRun(run).filter((r) => !wasStarted(step, r.requestId));
    if (step === "fix") return [fix!];
    const { requestIds, ...others } = conflicts!;
    return [{ ...others, requestId: requestIds[fixesOf(run).length] }];
  }

  // Unlike the other steps, a fix of conflicts and the final check obey the switch of the
  // project. They can come long after the task was started.
  const isOn = (sourceId: string) => workflowOf(workflows.list(), sourceId).on;

  const whyOff = (sourceId: string, step: StepId) =>
    isOn(sourceId) || (step !== "conflicts" && step !== "final")
      ? undefined
      : step === "final"
        ? "The workflow of this project is off. Turn it on to continue the final check."
        : "The workflow of this project is off. Turn it on, or choose Fix conflicts.";

  const offAt = (step: StepId) => (sourceId: string) => whyOff(sourceId, step);

  // What only the agent of a final check gets, so nothing that Ducky keeps holds it: a
  // new key, or what is missing.
  function fillFinal(
    runId: string,
    requestId: string,
    prompt: string,
    profile: ProfileId,
  ) {
    const run = workflows.run(runId)!;
    const last = lastCheck(run)!;
    if (last.requestId === requestId) {
      const key = randomBytes(32).toString("base64url");
      checks.saveKey(requestId, hashOf(key));
      return talking.message(
        ...([runId, requestId, "check"] as const),
        fillCheck(prompt, address(), key, ownerWords(run)),
      );
    }
    const state = checkState(last);
    const asks =
      state.kind === "sent" && state.text === undefined
        ? askOf(last)
        : undefined;
    if (asks && canPost(profile)) {
      const way = run.next.local ? "review" : "alone";
      return [
        reporting(runId, requestId, prompt, profile, way),
        pointsText(asks, "reviewer"),
      ].join("\n");
    }
    const filled = asks
      ? prompt.replaceAll(checkBlanks.missing, () => pointsText(asks, "fixer"))
      : fillMissing(
          prompt,
          state.kind === "sent" && state.text !== undefined
            ? { by: state.talk ? "talk" : "owner", text: state.text }
            : { by: "check", text: last.answer!.reason },
        );
    return reporting(runId, requestId, filled, profile);
  }

  // The prompt of an agent, and how it sends its report.
  const reporting = (
    runId: string,
    requestId: string,
    prompt: string,
    profile: ProfileId,
    way?: ReportWay,
  ) =>
    giveReport(
      ...([stores, address(), prompt] as const),
      ...([{ requestId, runId, profile, way }] as const),
    );

  // Every start of a workflow, for a step or for a blocked agent, with the same limits.
  async function start(
    run: Holder,
    starting: Starting,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const { agentId, launcher, orchestrator, requestId, step } = starting;
    const { begin, hold, off, wasStarted } = starting;
    const isLimited = () => starting.readsCode && services.limits.held();
    const message = agentId !== undefined;
    const everywhere = message && !starting.talk;
    const tool = orchestratorNames[orchestrator];
    const seen = seenIn(run.projectId, catalog);
    if (everywhere ? seen.errors.length : silent(catalog, orchestrator))
      return hold(
        everywhere ? uncheckedTools(seen) : `Ducky cannot check ${tool}.`,
      );
    const linked = projects.list().find((p) => p.id === run.projectId);
    if (linked && !message && !usesTool(linked, orchestrator))
      return wait(step, toolOff(orchestrator, linked), true);
    const access = accessTo(projects, catalog, run.projectId, orchestrator);
    if (access.kind === "gone") return stop(step, access.reason);
    if (access.kind !== "ready")
      return withoutProject(run, step, access.kind, access.reason);
    // It can be archived since it ended.
    if (message && !catalog.agents.some((a) => a.id === agentId))
      return stop(step, goneFrom(tool));
    const { sourceId } = access.project;
    const reason = off(sourceId);
    if (reason) return wait(step, reason, true);
    // It keeps its rank until it starts.
    const queue = ({ account, by, note }: Held): Waiting => ({
      ...hold(note),
      queue: {
        since: queueAt(run, step)?.since ?? new Date().toISOString(),
        ...{ by, account },
      },
    });
    const place = { id: requestId, launcher, ...{ owner: run.id, sourceId } };
    const held = slots.held(catalog, place);
    if (held) return queue(held);
    if (!message && !starting.placed) {
      // Restoring an older database brings back a workflow, but not its launches.
      const before =
        catalog.agents.some((a) => a.launchId === requestId) ||
        (await services.git.branchesOf(sourceId, launchBranch(requestId)).then(
          (found) => found.length > 0,
          () => null,
        ));
      if (before === null) return hold(git);
      if (before)
        return stop(step, `This step was already started. Check ${tool}.`);
    }
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return hold("Ducky is restarting for an update.");
    let full: Held | undefined;
    let late: string | undefined;
    const gate = () => {
      full = slots.held(catalog, place);
      late =
        full?.note ??
        (Date.now() - checkedAt > fresh
          ? "The start took too long, so Ducky checks again."
          : undefined) ??
        off(sourceId);
      const now = workAt(stores, run.id);
      const goesOn =
        starting.live?.() ??
        run.goesOn?.() ??
        (!!now && !now.dismissed && now.state.kind !== "stopped");
      return late ?? (goesOn ? undefined : "This workflow was stopped.");
    };
    try {
      // Two new worktrees at once can fail on the lock of the Git config.
      const { status, body } = await (message
        ? begin(gate)
        : alone("start " + sourceId, () => begin(gate)));
      if (wasStarted()) return wait(step);
      if (full) return queue(full);
      if (late) return hold(late);
      const error = "error" in body ? body.error : "The start was refused.";
      // Everything is on the code service, so the pull request may be opening by hand.
      if (status === 409 && error === nothingToSend)
        return {
          ...wait(
            step,
            workflows.run(run.id)?.next.local?.stays ? noWorkHere : noWork,
            true,
          ),
          blocked: "code",
        };
      // It is missing once an origin was added again.
      if ([noDefaultBranch(), noDefaultBranch(false)].some((e) => e === error))
        return wait(step, error, true);
      if (isLimited()) return hold(unchecked());
      return status === 502 ? hold(error) : stop(step, error);
    } catch (error) {
      if (wasStarted()) return wait(step);
      if (isLimited()) return hold(unchecked());
      return error instanceof Refusal && error.status !== 502
        ? stop(step, error.message)
        : hold("Ducky could not check everything it needs.");
    } finally {
      release();
    }
  }

  const launchFor = (
    catalog: Catalog,
    request: ApprovedLaunch,
    how: Omit<Planning, "planned" | "approvedBot">,
    byOwner?: true,
  ) =>
    launch(
      services,
      projects,
      bots,
      workflows,
      designs,
      catalog,
      directory,
      projectSnapshot,
      request,
      { ...how, planned: byOwner ? undefined : true, approvedBot: true },
    );

  // The message about the work of the author, which its worktree can still have.
  const askingFor = (run: Run, step: "open" | "commit") =>
    step === "commit"
      ? run.next.local!
      : {
          ...run.next.open!,
          prompt: fillLocal(run.next.open!.prompt, {
            summary: run.next.local
              ? reviewSummary(stores.local.findings(run.id))
              : undefined,
          }),
        };

  function startStep(
    run: Run,
    decision:
      | Extract<Decision, { kind: "start" }>
      | { step: "final"; pull: Pull; findings: number[] },
    // Absent for the message that asks for the commit or the pull request.
    approved: ApprovedLaunch | undefined,
    branch: string,
    catalog: Catalog,
    checkedAt: number,
    // The conversation that gets a final check.
    to?: Listener,
  ): Promise<Next> {
    const { step } = decision;
    const code = projects.assignment(run.id)!;
    const { stays } = run.next.local ?? {};
    const message = !approved?.bot;
    const asks =
      decision.step === "open" || decision.step === "commit"
        ? askingFor(run, decision.step)
        : undefined;
    const { requestId } = approved ?? asks!;
    const { orchestrator } = to?.launch ?? approved ?? code;
    const send = (gate: () => string | undefined) => {
      const agentId = code.agentId!;
      return publish(
        services,
        projects,
        () => catalogAndAgents(() => directory("every")),
        {
          ...{ requestId, agentId, draft: false },
          updatedAt: catalog.agents.find((a) => a.id === agentId)?.updatedAt,
          prompt: fillBranch(asks!.prompt, run.id, branch),
        },
        {
          ...{ projectId: run.projectId, tool: orchestrator },
          ...{ branch, gate, stays },
        },
        (prompt) => reporting(run.id, requestId, prompt, code.profile),
      );
    };
    const starting: Starting = {
      ...{ step, requestId, orchestrator, ...(!stays && { readsCode: true }) },
      agentId: to?.agentId ?? (message ? (code.agentId ?? "") : undefined),
      talk: to && true,
      launcher: to
        ? heardBy(to, projects)
        : approved?.bot && withOwner(run, requestId, approved),
      // Only the switch of the project asks for the owner there.
      hold: (note) =>
        step === "conflicts" || step === "final"
          ? wait(step, note)
          : still(run, step, note),
      off: (sourceId) => whyOff(sourceId, step),
      wasStarted: () => !!wasStarted(step, requestId),
      begin(gate) {
        if (!("pull" in decision)) return send(gate);
        const { findings, pull } = decision;
        const known = { prNumber: pull.number, revision: pull.head! };
        const { prompt } = approved!;
        const request: ApprovedLaunch = {
          ...approved!,
          ...(stays ? { revision: pull.head! } : known),
          ...(to ? toTalk(to) : message && { existingAgentId: code.agentId }),
          prompt: fillBranch(
            stays
              ? fillLocal(prompt, { commit: pull.head! })
              : fillBlanks(prompt, { ...known, findings }),
            run.id,
            branch,
          ),
        };
        return launchFor(catalog, request, {
          ...{ gate, workflow: run.id },
          ...(stays
            ? { local: { branch, title: run.title, place: code.workspaceId } }
            : { branch, sending: findings }),
          baseRevision: step === "conflicts" ? pull.base : undefined,
          fill: (prompt) =>
            step === "final"
              ? fillFinal(run.id, requestId, prompt, approved!.profile)
              : reporting(run.id, requestId, prompt, approved!.profile),
        });
      },
    };
    return start(run, starting, catalog, checkedAt);
  }

  // A reviewer that writes in Ducky, also for a final check, or the message about its
  // findings. What only its agent gets is added just before the start, so nothing that Ducky
  // keeps holds it.
  function startLocal(
    run: Run,
    { commit, step }: { step: "review" | "fix" | "final"; commit: string },
    approved: ApprovedLaunch,
    branch: string,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const code = projects.assignment(run.id)!;
    const message = !approved.bot;
    const { requestId, orchestrator, prompt } = approved;
    const starting: Starting = {
      ...{ step, requestId, orchestrator },
      agentId: message ? (code.agentId ?? "") : undefined,
      launcher: approved.bot && withOwner(run, requestId, approved),
      hold: (note) =>
        step === "final" ? wait(step, note) : still(run, step, note),
      off: (sourceId) => whyOff(sourceId, step),
      wasStarted: () => !!wasStarted(step, requestId),
      begin: (gate) =>
        launchFor(
          catalog,
          {
            ...{ ...approved, revision: commit },
            existingAgentId: message ? code.agentId : undefined,
            prompt: fillBranch(
              fillLocal(prompt, { commit }),
              ...([run.id, branch] as const),
            ),
          },
          {
            ...{ gate, workflow: run.id },
            local: { branch, title: run.title, place: code.workspaceId },
            fill: (prompt) =>
              step === "final"
                ? fillFinal(run.id, requestId, prompt, approved.profile)
                : reporting(
                    ...([run.id, requestId, prompt] as const),
                    ...([approved.profile] as const),
                    step === "review" ? "review" : "fixes",
                  ),
          },
        ),
    };
    return start(run, starting, catalog, checkedAt);
  }

  // Which reason of a reviewer the task shows. The page can link to a limit or an account.
  // A limit comes first, because it keeps the rank of the reviewers that wait for a place.
  const weightOf = (next: Next) =>
    next.kind !== "waiting" || !next.queue
      ? 0
      : next.queue.by
        ? 2
        : next.queue.account
          ? 1
          : 0;

  // Which reviewers this commit does not need. Undefined when the code service has
  // another one now, or gives no answer until its limit ends. Without an answer about
  // every file, all of them review.
  async function findSkipped(
    { projectId, rules = {} }: Run,
    { head, number }: Pull,
  ): Promise<Run["skipped"]> {
    const commit = head!;
    const { repository } = projects.list().find((p) => p.id === projectId)!;
    try {
      const files = await services.readChangedFiles(repository, number);
      // Read last, so that the files are not from a commit before this one.
      const facts = await services.readMergeFacts(repository, number);
      if (facts.head !== commit) return;
      const reasons =
        files.length === facts.files
          ? Object.entries(rules).flatMap(([id, rule]) => {
              const reason = whySkipped(rule, files);
              return reason ? [[id, reason]] : [];
            })
          : [];
      return { commit, reasons: Object.fromEntries(reasons) };
    } catch {
      return services.limits.held() ? undefined : { commit, reasons: {} };
    }
  }

  // The same before there is a pull request, from Git.
  async function findSkippedHere(
    { projectId, rules = {} }: Run,
    { commit, start }: Pick<Work, "commit" | "start">,
  ): Promise<Run["skipped"]> {
    const { sourceId } = projects.list().find((p) => p.id === projectId)!;
    const reasons: [string, string][] = [];
    try {
      const files = await readFiles(services.git, sourceId, start, commit);
      for (const [id, rule] of Object.entries(rules)) {
        const reason = whySkipped(rule, files);
        if (reason) reasons.push([id, reason]);
      }
    } catch {
      return { commit, reasons: {} };
    }
    return { commit, reasons: Object.fromEntries(reasons) };
  }

  // All the reviewers start now, as far as there is room.
  async function startReviews(
    run: Run,
    { reviews }: Facts,
    begin: (approved: ApprovedLaunch) => Promise<Next>,
  ): Promise<{ next: Next; failed?: string }> {
    let held: Next | undefined;
    for (const approved of approvedFor(run, "review")) {
      const { requestId } = approved;
      // A review of the owner took its place.
      if (
        reviews.some((r) => !r.requestId) &&
        !reviews.some((r) => r.requestId === requestId)
      )
        continue;
      const next = await begin(approved);
      if (wasStarted("review", requestId)) continue;
      // What holds one back, such as its tool, may not hold the others.
      if (next.kind !== "stopped") {
        if (!held || weightOf(next) > weightOf(held)) held = next;
        continue;
      }
      const { name } = reviewerOf(approved);
      return {
        next: { ...next, reason: `${name}: ${next.reason}` },
        failed: requestId,
      };
    }
    return { next: held ?? wait("review") };
  }

  // The pull request was merged with the commit of the last check.
  function settleMerged(run: Run, event: Merged) {
    endTask(run);
    const byDucky = event.by === "ducky";
    const reason = byDucky ? "Ducky merged the pull request." : pullMerged;
    const state = withTime(stop("final", reason));
    const more = { state, dismissed: true, seen: undefined } as const;
    if (workflows.note(run.id, lastCheck(run)!, event, more) && byDucky)
      merged();
  }

  // What the owner has to look at before the merge of a task that was reviewed in Ducky.
  function whyHeld({ id, next }: Run) {
    if (!next.local) return;
    const counts = countFindings(stores.local.findings(id));
    return (
      secretNote(counts) ??
      (counts.open
        ? "The review in Ducky has findings without an answer."
        : undefined)
    );
  }

  // The Chief of Staff gave this answer in the conversation of the task. Ducky knows that the
  // owner began that turn, and not what they asked for. A text of somebody else can have
  // asked for it, so this is no click of the owner.
  async function whyOnlyYou(run: Run, { answer }: Check, repository: string) {
    if (!answer?.talk) return;
    const [task, pull] = await Promise.all([
      !run.taskId || services.wroteTask(run.taskId).catch(() => undefined),
      services.wrotePull(repository, run.pull!.number).catch(() => undefined),
    ]);
    if (task && pull) return;
    const why =
      task === false
        ? "Somebody else wrote or changed something in the task."
        : pull === false
          ? "Somebody else wrote something on the pull request."
          : "Ducky could not read who wrote the task and the comments.";
    return `${why} The answer Merge came from the conversation, so you confirm this merge yourself.`;
  }

  // Merges what was checked, or says why not. Only the owner can end a reason that does
  // not pass.
  async function mergeNow(
    run: Run,
    check: Check,
    { repository, sourceId }: DuckyProject,
    { heldAt: held = 0, mergedAt }: NonNullable<Facts["final"]>,
    branch: string,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<{ wait: Waiting } | { asks: string } | "merged"> {
    const step = "final";
    const off = whyOff(sourceId, step);
    if (off) return { wait: wait(step, off, true) };
    const reason = whyHeld(run);
    if (reason) return { asks: reason };
    if (plans.paused())
      return {
        wait: {
          ...wait(step, pausedNote),
          queue: {
            since: queueAt(run, step)?.since ?? new Date().toISOString(),
            by: "switch",
          },
        },
      };
    // What takes too long becomes a question.
    const later = (reason: string) =>
      Date.now() - Math.max(held, Date.parse(check.answer!.at)) > waitsFor
        ? { asks: reason }
        : { wait: wait(step, reason) };
    const everyone = await directory("every");
    const seen = seenIn(run.projectId, everyone);
    if (seen.errors.length)
      return later(
        uncheckedTools(seen, ", where an agent may work on this branch"),
      );
    if (
      (await describeAgents(everyone, sourceId)).some(
        (a) => a.branch === branch && ["running", "waiting"].includes(a.status),
      )
    )
      return later("An agent works on the branch of this pull request.");
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release)
      return { wait: wait(step, "Ducky is restarting for an update.") };
    const stopped = () => {
      const now = workflows.run(run.id);
      if (!now || now.dismissed || now.state.kind !== "waiting")
        return "This workflow was stopped.";
      if (!projects.enabled().has(sourceId)) return notInDucky;
      if (!merging(now, sourceId)) return "You merge this pull request.";
      const held = whyHeld(now);
      if (held) return held;
      if (isNewer(stores.local.findings(run.id), check.at))
        return "A review in Ducky changed since the final check, so Ducky checks it again.";
      if (plans.paused()) return pausedNote;
      // The Mac can sleep between two reads.
      if (Date.now() - checkedAt > fresh)
        return "The last look took too long, so Ducky checks again.";
      return (
        whyOff(sourceId, step) ??
        (fixing(run.pull!, catalog)
          ? "An agent is fixing this pull request."
          : undefined)
      );
    };
    try {
      // The repair is what the branch waits for.
      if (!run.repair) {
        const health = await services
          .readHealth(repository)
          .catch(() => "unread" as const);
        if (health === "unread")
          return later(
            "Ducky could not read the checks of the default branch.",
          );
        const reason = health && holdsMerges(health);
        if (reason) {
          heldAt.set(run.id, Date.now());
          return { wait: wait(step, reason) };
        }
      }
      const refused = await mergeChecked(
        services,
        merges,
        run.pull!.url,
        check,
        {
          ...{ mergedAt, stopped },
          onlyYou: () => whyOnlyYou(run, check, repository),
          guarded: () => checks.mergingOf(sourceId).guarded,
          begin: () =>
            workflows.note(run.id, check, {
              ...{ kind: "merging", at: new Date().toISOString() },
            }),
        },
      );
      if (!refused) return "merged";
      return refused.passes ? later(refused.reason) : { asks: refused.reason };
    } finally {
      release();
    }
  }

  const returns = createReturns(services, stores);

  const talking = createTalking(stores, talks, {
    ...{ address, directory, launchFor, services, start, turnOf },
  });

  const unblock = createUnblock(services, stores, {
    ...{ launchFor, start, turnOf, address, talking },
  });

  // Whether the Chief of Staff completes the tasks of a project, for an answer of this time.
  const mergesFor = (sourceId: string, at: string) =>
    letsMerge(sourceId, {
      bots: bots.list(),
      workflows: {
        ...{ saved: workflows.list(), runs: [] },
        merging: checks.merging(),
      },
    }) && mayMerge(checks.mergingOf(sourceId), at);

  const ending = createCompletions(services, stores, {
    ...{ address, launchFor, mergesFor, start, talking, turnOf },
    ...{ completed: merged, lastSeen, recent: overview },
  });

  // A pause of its code. It then waits, and nothing is read or decided. The next check
  // after the pause goes on. A pause of the tasks holds only the launches that read one.
  function isPaused({ id, projectId, state }: Run) {
    const project = projects.list().find((p) => p.id === projectId);
    const note = project && pausedReason(project, "code");
    if (note && state.kind === "waiting" && state.note !== note)
      workflows.change(id, { state: { ...state, note, you: undefined } });
    return !!note;
  }

  // Whether somebody can have to answer the designer now. A design that is written can wait
  // for the owner for days, so it needs no list of the agents and no question to its tool at
  // each check. The overview has its own list, and sees when the designer works again.
  function mayAsk(design: Design) {
    const run = workAt(stores, design.build.requestId);
    return (
      !!run &&
      (!!openBlock(run) ||
        (!whyOwner(stores, run) && !designers.isWritten(design.id)))
    );
  }

  // The question of a designer, which ended its turn with it or waits inside its turn.
  async function advanceDesign(design: Design, catalog: Catalog) {
    const checkedAt = Date.now();
    const project = projects.list().find((p) => p.id === design.projectId);
    const found = await designers.follow(design, catalog);
    const work = design.build.requestId;
    if (!found || !project || pausedReason(project, "code")) return;
    const { agent, last, place, state } = found;
    const access = accessTo(projects, catalog, design.projectId);
    const none: Turn = { kind: "none" };
    const turn = await turnOf(last, catalog);
    const facts: Facts = {
      now: checkedAt,
      turns: {
        ...{ code: none, open: none, fix: none, final: none, conflicts: none },
        design: turn,
      },
      reviews: [],
      ...(access.kind !== "ready" && { project: access }),
    };
    const isMissing = state.kind === "missing";
    const asks =
      turn.kind === "working"
        ? !!turn.asks
        : isMissing && !!place && turn.kind === "done" && turn.rested;
    const decision: Decision = {
      ...wait("code", isMissing ? state.reason : undefined),
      ...(isMissing && { you: true }),
      ...(asks && { blocked: "design", launch: design.id }),
    };
    const next = await unblock(
      ...([
        workAt(stores, work)!,
        decision,
        facts,
        catalog,
        checkedAt,
      ] as const),
    );
    designs.setWaits(
      design.id,
      next?.kind === "waiting" && (next.note || next.queue)
        ? { note: next.note, queue: next.queue }
        : undefined,
    );
    // Nothing more comes from Ducky now.
    if (
      !next &&
      agent &&
      !isAtWork(turn) &&
      !("rested" in turn && !turn.rested)
    )
      designers.leave(design.id, agent.updatedAt);
  }

  // The agents that wait inside their turn for the owner, in their tool, and when each one
  // last did something.
  const waitsForOwner = new Map<string, string>();

  // The work that this agent does for Ducky.
  const workOfAgent = (id: string) =>
    projects
      .allAssignments()
      .filter((a) => a.agentId === id || a.existingAgentId === id)
      .flatMap(
        ({ requestId, workflow }) =>
          workAt(
            stores,
            workflow ?? designs.get(requestId)?.build.requestId ?? requestId,
          ) ?? [],
      )
      .at(-1);

  // Whether its question is in its task: the Chief of Staff answers it, or the task asks the
  // owner. Until Ducky looked, it can be.
  function asksInTask({
    id,
    status,
    updatedAt,
  }: Pick<Catalog["agents"][number], "id" | "status" | "updatedAt">) {
    if (status !== "waiting" || waitsForOwner.get(id) === updatedAt)
      return false;
    const run = workOfAgent(id);
    if (!run || run.dismissed || run.state.kind !== "waiting") return false;
    const block = openBlock(run)?.block;
    return (block?.asked && block.agentId === id) || !whyOwner(stores, run);
  }

  function noteWaiting(catalog: Catalog) {
    waitsForOwner.clear();
    for (const { id, status, updatedAt } of catalog.agents) {
      const run = status === "waiting" ? workOfAgent(id) : undefined;
      const block = run && openBlock(run)?.block;
      if (run && !(block?.asked && block.agentId === id))
        waitsForOwner.set(id, updatedAt);
    }
  }

  async function advance(run: Run, catalog: Catalog): Promise<void> {
    const checkedAt = Date.now();
    const back = await returns.holds(run.id, catalog, turnOf);
    if (back && "note" in back) {
      const { step } = run.state as Extract<RunState, { step: StepId }>;
      const state = wait(step, back.note);
      if (!isDeepStrictEqual(run.state, state))
        workflows.change(run.id, { state: withTime(state) });
      return;
    }
    const facts = await readFacts(run, catalog);
    // The time until the code service answers again does not count as a wait that lasts
    // too long.
    if (services.limits.held()) heldAt.set(run.id, checkedAt);
    let { decision, result }: Decided =
      back && !facts.pull && !facts.project
        ? {
            decision: {
              ...stop("code", back.why),
              ...{ blocked: "code", onlyYou: back.you },
            },
          }
        : decide(run, facts);
    // Undefined when the workflow goes on as without the Chief of Staff.
    const unblocked = async (decision: Decision) => {
      const next = await unblock(run, decision, facts, catalog, checkedAt);
      run = workflows.run(run.id)!;
      return next;
    };
    const blocked = await unblocked(decision);
    while (
      !blocked &&
      (decision.kind === "note" || decision.kind === "committed")
    ) {
      // Its agent answered, or the owner acted, since this check began.
      if (decision.kind === "note") {
        if (!workflows.note(run.id, lastCheck(run)!, decision.event)) return;
      } else {
        const now = workflows.run(run.id)!;
        if (now.dismissed || now.state.kind === "stopped") return;
        const local = { ...now.local, ...decision.work };
        workflows.change(run.id, { local });
      }
      run = workflows.run(run.id)!;
      // Work that stays on this Mac can end with this commit, so Git says more now.
      if (run.next.local?.stays && !facts.here) return advance(run, catalog);
      ({ decision, result } = decide(run, facts));
    }
    const here = facts.here !== "unread" ? facts.here?.pull : undefined;
    // Before the state says that it is finished.
    if (here && (run.result || result)) {
      const { sourceId } = projects.list().find((p) => p.id === run.projectId)!;
      await noteEnd(run, sourceId, here);
      run = workflows.run(run.id)!;
    }
    if (decision.kind === "same") return;
    const pull =
      facts.pull && facts.pull !== "unread"
        ? { number: facts.pull.number, url: facts.pull.url }
        : run.pull;
    // With its pull request open, how the agent that wrote it ended says nothing more.
    const isOver = (id: Exclude<StepId, "review">) => {
      // Its agent ended without the code, because the design cannot work.
      if (id === "code" && back && !pull) return false;
      if (id === "commit") return !!run.local?.commit;
      const turn = facts.turns[id];
      return (
        turn.kind === "done" ||
        (!!pull &&
          (id === "code" || id === "open") &&
          turn.kind === "unsure" &&
          turn.rested)
      );
    };
    const done = stepId.options.filter(
      (id) =>
        // Conflicts and final checks can come again, and each reviewer ends by itself.
        id !== "conflicts" &&
        id !== "final" &&
        (run.done?.includes(id) || (id !== "review" && isOver(id))),
    );
    const now = new Date().toISOString();
    const reviews = { ...run.reviews };
    for (const { requestId, turn } of facts.reviews) {
      if (!requestId) continue;
      const reviewed = reviewedAs(turn, reviews[requestId], now);
      if (reviewed) reviews[requestId] = reviewed;
      else delete reviews[requestId];
    }
    // Every fix until now is over when the decision is about something else.
    const settled =
      decision.kind === "start" ||
      !("step" in decision && decision.step === "conflicts")
        ? facts.fixes?.length
        : undefined;
    // Something else can hold back a start that waited for a place. It then holds back
    // no other one, and keeps its rank.
    const ranked = (next: Next): Next => {
      if (next.kind !== "waiting" || next.queue || next.you) return next;
      const queue = queueAt(run, next.step);
      const now = { ...run, state: next, ...(settled && { settled }) };
      return queue && toStart(now, stores).length
        ? { ...next, queue: { since: queue.since } }
        : next;
    };
    const wasHeld = run.state.kind === "waiting" && !!run.state.queue?.account;
    const change = (next: Next, dismissed?: true) =>
      workflows.change(run.id, {
        state: withTime(
          ranked(
            next.kind === "waiting" && next.note === noCode
              ? { ...next, note: unchecked() }
              : next,
          ),
        ),
        // Only once it goes on, because each change makes the pages read again.
        ...(wasHeld &&
          !(next.kind === "waiting" && next.queue?.account) && {
            heldUntil: now,
          }),
        // Nothing was read when its project does not answer.
        ...(facts.reviews.length && { reviews }),
        ...(pull && { pull }),
        ...(done.length && { done }),
        ...(settled && { settled }),
        ...(facts.final && {
          seenHead: {
            commit: (here ?? (facts.pull as Pull)).head!,
            at: new Date(facts.final.seenAt).toISOString(),
          },
        }),
        ...{ result, dismissed, seen: undefined },
        // Forgotten once the step goes on, or once it waits for the owner.
        ...((decision.kind !== "waiting" || decision.you) && {
          again: undefined,
        }),
        ...(result && { late: undefined }),
      });
    if (blocked || decision.kind === "note") return blocked && change(blocked);
    // The owner decides about the last check.
    const ask = (reason: string) => {
      const now = workflows.run(run.id)!;
      if (workflows.note(run.id, lastCheck(now)!, asked(reason)))
        change({ kind: "ready", ...result });
    };
    // Starts an agent of the final check. One that cannot start asks the owner.
    const startFinal = async (
      step: Omit<ApprovedLaunch, "requestId">,
      requestId: string,
      pull: Pull,
      failed: string,
      to?: Listener,
    ) => {
      const next = await startStep(
        run,
        { step: "final", pull, findings: [] },
        { ...step, requestId },
        facts.branch!,
        catalog,
        checkedAt,
        to,
      );
      if (next.kind === "stopped") ask(`${failed} ${next.reason}`);
      else change(next);
    };
    // What a crash must not lose. The other starts would pass in front without the queue.
    const atFinal = () =>
      change({ ...wait("final"), queue: queueAt(run, "final") });
    // The reviewers of a commit that the code service does not have.
    const reviewHere = async () => {
      change({ ...wait("review"), queue: queueAt(run, "review") });
      const { commit = "", start = "" } = run.local ?? {};
      if (
        Object.keys(run.rules ?? {}).length &&
        !facts.reviews.some(isStarted) &&
        run.skipped?.commit !== commit
      ) {
        const skipped = await findSkippedHere(run, { commit, start });
        workflows.change(run.id, { skipped });
        run = workflows.run(run.id)!;
      }
      const { next, failed } = await startReviews(run, facts, (approved) =>
        startLocal(
          ...([run, { step: "review", commit }, approved] as const),
          ...([facts.branch!, catalog, checkedAt] as const),
        ),
      );
      if (failed) reviews[failed] = { end: "failed", at: now };
      change(next);
    };
    // Before the start, so that a crash or another check cannot ask twice.
    const fixHere = async ({
      commit,
      findings,
    }: Extract<Decision, { step: "fix"; commit: string }>) => {
      const { sends = [], ...local } = run.local!;
      const last = sends.at(-1);
      const waits = last && !wasStarted("fix", last.requestId);
      const send = {
        requestId: waits ? last.requestId : randomUUID(),
        ...{ at: now, commit, findings },
      };
      change({ ...wait("fix"), queue: queueAt(run, "fix") });
      workflows.change(run.id, {
        local: {
          ...local,
          sends: [...(waits ? sends.slice(0, -1) : sends), send],
        },
      });
      run = workflows.run(run.id)!;
      const next = await startLocal(
        run,
        { step: "fix", commit },
        { ...run.next.fix!, requestId: send.requestId },
        ...([facts.branch!, catalog, checkedAt] as const),
      );
      if (next.kind !== "stopped") return change(next);
      // The findings can stay as they are, so the owner always has another way on.
      const failed = { ...send, failed: next.reason };
      workflows.change(run.id, {
        local: {
          ...run.local,
          sends: [...run.local!.sends!.slice(0, -1), failed],
        },
      });
      change(wait("fix", failedNote(next.reason, facts), true));
    };
    const last = lastCheck(run);
    const state = last && checkState(last);
    switch (decision.kind) {
      case "over": {
        if (facts.here) {
          endHere(run, "branch");
          return;
        }
        const { pull } = facts;
        const event =
          pull && pull !== "unread" && pull.state === "MERGED"
            ? mergeOf(run, pull.head)
            : undefined;
        if (event) return settleMerged(run, event);
        if (pull && pull !== "unread" && pull.state === "MERGED") endTask(run);
        return change(stop(decision.step, decision.reason), true);
      }
      case "check": {
        const { head, into } = decision.pull;
        const project = projects.list().find((p) => p.id === run.projectId);
        if (!project) return;
        // Also for what the owner approved before these rules.
        const tasks = services.writtenTasks(run.taskId);
        const check = currentCheck(run, project, into, tasks);
        // Before the start, so that a crash cannot start another one.
        const requestId =
          state?.kind === "checking" ? last!.requestId : randomUUID();
        atFinal();
        workflows.addCheck(run.id, {
          ...{ requestId, head: head!, base: into ?? "", at: now, events: [] },
        });
        const failed = "The final check did not start.";
        const to = await talking.ready(
          ...([run, "final", offAt("final"), catalog, checkedAt] as const),
        );
        if ("next" in to)
          return to.next.kind === "stopped"
            ? ask(`${failed} ${to.next.reason}`)
            : change(to.next);
        return startFinal(check, requestId, decision.pull, failed, to);
      }
      case "send": {
        const { final } = run.next;
        atFinal();
        let sent = state;
        if (sent?.kind === "back") {
          const to = final![sent.to] ? sent.to : "author";
          sent = { kind: "sent", at: now, to, requestId: randomUUID() };
          if (!workflows.note(run.id, last!, sent)) return;
        }
        if (sent?.kind !== "sent") return;
        const asks = sent.text === undefined ? askOf(last!) : undefined;
        const reviewer = reviewerAsked(run, last!, sent);
        if (reviewer) {
          const failed = "Ducky could not ask the reviewer.";
          const approved = {
            ...{ ...reviewer, requestId: sent.requestId },
            // It never shares a worktree, where another agent can work since.
            prompt: fillWorktree(reviewer.prompt, "new"),
          };
          const { requestId, ...step } = approved;
          if (!run.next.local)
            return startFinal(step, requestId, decision.pull, failed);
          const next = await startLocal(
            run,
            { step: "final", commit: decision.pull.head! },
            approved,
            ...([facts.branch!, catalog, checkedAt] as const),
          );
          return next.kind === "stopped"
            ? ask(`${failed} ${next.reason}`)
            : change(next);
        }
        return startFinal(
          final![sent.to] ?? final!.author,
          sent.requestId,
          decision.pull,
          asks
            ? "Ducky could not ask for the proof."
            : sent.text === undefined
              ? "Ducky could not send the work back."
              : "Ducky could not send your answer.",
        );
      }
      case "merge": {
        const project = projects.list().find((p) => p.id === run.projectId);
        if (!project) return;
        atFinal();
        const ended = await mergeNow(
          ...([{ ...run, pull }, last!, project] as const),
          ...([facts.final!, facts.branch!, catalog, checkedAt] as const),
        );
        if (ended !== "merged") {
          if (services.limits.held()) return change(wait("final", noCode));
          return "asks" in ended ? ask(ended.asks) : change(ended.wait);
        }
        const now = workflows.run(run.id)!;
        const event = mergeOf(now, last!.head);
        return event && settleMerged(now, event);
      }
      case "start":
        // A crash during the start must not lose what the steps ended with.
        if (decision.step === "conflicts" || decision.step === "review")
          change({
            ...wait(decision.step),
            // The other starts would pass in front without it.
            queue: queueAt(run, decision.step),
          });
        if (decision.step === "review") {
          const { pull } = decision;
          if (
            Object.keys(run.rules ?? {}).length &&
            !facts.reviews.some(isStarted) &&
            run.skipped?.commit !== pull.head
          ) {
            const skipped = await findSkipped(run, pull);
            if (!skipped)
              return change(
                wait(
                  "review",
                  services.limits.held()
                    ? noCode
                    : "The pull request changed. Ducky checks it again.",
                ),
              );
            // Before the first start, so that a crash cannot change the answer.
            workflows.change(run.id, { skipped });
            run = workflows.run(run.id)!;
          }
          // The owner can also stop it between two starts.
          const { next, failed } = await startReviews(run, facts, (approved) =>
            startStep(
              ...([run, decision, approved] as const),
              ...([facts.branch!, catalog, checkedAt] as const),
            ),
          );
          if (failed) reviews[failed] = { end: "failed", at: now };
          return change(next);
        }
        const [approved] =
          decision.step === "open" || decision.step === "commit"
            ? []
            : approvedFor(run, decision.step);
        const next = await startStep(
          ...([run, decision, approved] as const),
          ...([facts.branch!, catalog, checkedAt] as const),
        );
        return change(
          (next.kind !== "ready" && (await unblocked(next))) || next,
        );
      case "local":
        return decision.step === "review" ? reviewHere() : fixHere(decision);
      case "committed":
        return;
      default:
        return change(decision);
    }
  }

  // The reviewers of a workflow that stopped, and that were not seen to end.
  const goingOn = ({ done, next, reviews, state }: Run) =>
    state.kind === "stopped" && !done?.includes("review")
      ? (next.review ?? []).filter(
          ({ requestId }) =>
            !reviews?.[requestId] && wasStarted("review", requestId),
        )
      : [];

  // The launches of the reviewers that sent their review to Ducky.
  const sentTo = (id: string) =>
    new Set(stores.local.reviews(id).map((r) => r.id));

  async function followReviewers({ id }: Run, catalog: Catalog) {
    const run = workflows.run(id)!;
    const reviews = { ...run.reviews };
    for (const approved of goingOn(run)) {
      const { requestId } = approved;
      const found = await turnOf(projects.assignment(requestId), catalog);
      const { turn } = run.next.local
        ? heard({ ...reviewerOf(approved), requestId, turn: found }, sentTo(id))
        : { turn: found };
      // An older run, or one that the owner took away, does not speak for it.
      const at =
        run.dismissed || !run.reviews ? undefined : new Date().toISOString();
      const reviewed = reviewedAs(turn, undefined, at);
      if (reviewed) reviews[requestId] = reviewed;
    }
    if (Object.keys(reviews).length > Object.keys(run.reviews ?? {}).length)
      workflows.review(id, reviews);
  }

  // What Git says about work that stays on this Mac, without a question to a tool. One check
  // of all tasks reads each folder once, because finished work can wait for days.
  function lookingHere() {
    const folders = new Map<string, ReturnType<typeof readFolder>>();
    return async (run: Run) => {
      const project = projects.list().find((p) => p.id === run.projectId);
      if (!project || !run.local?.commit) return;
      const { sourceId } = project;
      const reading = folders.get(sourceId) ?? readFolder(sourceId);
      folders.set(sourceId, reading);
      const folder = await reading;
      const names = await branchesFor(run, sourceId, [...folder.heads.keys()]);
      if (names.length !== 1) return;
      return readHere(run, sourceId, names[0], folder);
    };
  }

  // A pull request that ended needs nobody, and neither does its workflow.
  async function retire(run: Run, lookHere: ReturnType<typeof lookingHere>) {
    const { id, checks, pull, projectId, state } = run;
    const project = projects.list().find((p) => p.id === projectId);
    if (!project) return;
    if (run.next.local?.stays) {
      if ((await lookHere(run))?.merged) endHere(run, "branch");
      return;
    }
    // The owner can have opened it since the workflow stopped.
    const names = pull ? [] : await branchesFor(run, project.sourceId);
    // Nobody can tell which of them has its work.
    if (names.length > 1) return;
    const item = pull?.number ?? names[0];
    const found = await services
      .readOutcomes(project.repository, [item])
      .get(item)!;
    if (!found.length) return;
    const is = (state: Pull["state"]) => found.some((p) => p.state === state);
    if (is("MERGED") && !is("OPEN") && checks && pull) {
      const { head } = await services.readMergeFacts(
        project.repository,
        pull.number,
      );
      const event = mergeOf(run, head);
      if (event) return settleMerged(run, event);
    }
    if (is("MERGED") && !is("OPEN")) endTask(run);
    if (is("OPEN")) workflows.markClosed(id, false);
    else if (is("MERGED") || state.kind === "ready") workflows.dismiss(id);
    else workflows.markClosed(id, true);
  }

  // The ready workflows whose pull request has conflicts, or a commit that was not
  // checked, in the answer that the pages share. So the others ask the code service for
  // nothing.
  async function woken(runs: Run[], lookHere: ReturnType<typeof lookingHere>) {
    // Another review of the task can find more after the others.
    const more = runs.filter(
      (run) =>
        run.next.local &&
        run.state.kind === "ready" &&
        unsentIn(run, stores.local.findings(run.id)).length,
    );
    const awake = new Set(more.map(({ id }) => id));
    // The default branch has the work, or somebody committed since.
    const finished = runs.filter(
      (run) => run.next.local?.stays && run.state.kind === "ready",
    );
    await Promise.all(
      finished.map(async (run) => {
        const found = await lookHere(run).catch(() => undefined);
        if (
          found?.merged ||
          (found && found.pull.head !== run.local!.end?.commit)
        )
          awake.add(run.id);
      }),
    );
    // Without this answer, the other tasks stay ready. The page says what failed.
    for (const id of await outdated(runs).catch(() => [])) awake.add(id);
    return awake;
  }

  async function outdated(runs: Run[]) {
    const watched = runs.filter(
      ({ next, state }) =>
        state.kind === "ready" &&
        !next.local?.stays &&
        (next.conflicts || next.final),
    );
    if (!watched.length) return [];
    const data = await overview();
    const stuck = data.prs.filter(
      (pr) => pr.conflicts && !pr.conflictsUnsure && handlesConflicts(pr, data),
    );
    const urls = new Set(stuck.map((pr) => pr.url.toLowerCase()));
    const heads = new Map(
      data.prs.map((pr) => [pr.url.toLowerCase(), pr.headRefOid]),
    );
    const needsCheck = (run: Run) => {
      const head = heads.get(run.pull?.url.toLowerCase() ?? "");
      const last = lastCheck(run);
      return !!run.next.final && !!head && head !== last?.head && !isSpent(run);
    };
    return watched
      .filter(
        (run) =>
          (run.next.conflicts && urls.has(run.pull?.url.toLowerCase() ?? "")) ||
          needsCheck(run) ||
          // A crash can come between a start and what the run says about it.
          fixesOf(run).length > (run.settled ?? 0),
      )
      .map(({ id }) => id);
  }

  // The next check continues it. It decides again from everything that is true then.
  function resume(run: Run, at?: string, idle?: Set<string>, again?: true) {
    const { id, state } = run;
    // Another click was first.
    if (!run.dismissed && state.kind !== "stopped") return ok();
    if (!canResume(run))
      return refuse(
        409,
        "This workflow ended, so it cannot continue. Start an agent on the task instead.",
      );
    if (at && state.kind === "stopped" && state.at !== at)
      return refuse(409, "This workflow changed. Check it again.");
    const project = projects.list().find((p) => p.id === run.projectId);
    if (project && !hasCode(project) && !run.next.local?.stays)
      return refuse(
        409,
        "This workflow ends in a pull request, and its project has no code service now. Start an agent on the task instead, or choose one for Code in the services of the project.",
      );
    workflows.resume(id, again);
    if (idle) renewReviewers(workflows.run(id)!, idle);
    return ok();
  }

  function setMerging({
    sourceId,
    ...request
  }: Extract<WorkflowRequest, { type: "merging" | "guard" }>) {
    if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
    if (request.type === "guard") {
      checks.setGuarded(sourceId, request.guarded);
      return ok();
    }
    const { answering, by } = request;
    const refused = answering && setAnswering({ sourceId, by: answering });
    if (refused && refused.status !== 200) return refused;
    checks.setMerger(sourceId, by);
    return ok();
  }

  // Whether a project without a choice of its own gets answers when My team says so.
  function wouldAnswer(sourceId: string) {
    const { final, on } = workflowOf(workflows.list(), sourceId);
    return (
      on &&
      !choiceOf(checks.answering(), sourceId) &&
      !!chiefOf(bots.list(), sourceId, final)
    );
  }

  function setAnswering({
    sourceId,
    by,
    named = [],
  }: Omit<Extract<WorkflowRequest, { type: "answering" }>, "type">) {
    const isTeam = sourceId === teamId;
    if (isTeam ? by === "team" : !projects.enabled().has(sourceId))
      return refuse(403, notInDucky);
    const { final } = workflowOf(workflows.list(), sourceId);
    // The projects of My team without one stay with the owner.
    if (by === "lead" && !isTeam && !chiefOf(bots.list(), sourceId, final))
      return refuse(409, noChief);
    // One of them can have got its Chief of Staff on another device since.
    const unnamed =
      isTeam && by === "lead"
        ? projects
            .list()
            .find((p) => !named.includes(p.sourceId) && wouldAnswer(p.sourceId))
        : undefined;
    if (unnamed)
      return refuse(
        409,
        `The Chief of Staff would now answer in ${unnamed.name} too. Check the list, then choose again.`,
      );
    checks.setAnswerer(sourceId, by);
    return ok();
  }

  function setApproving({
    sourceId,
    by,
  }: Omit<Extract<WorkflowRequest, { type: "approving" }>, "type">) {
    if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
    const { final } = workflowOf(workflows.list(), sourceId);
    if (by === "lead" && !chiefOf(bots.list(), sourceId, final))
      return refuse(409, noChief);
    checks.setApprover({ sourceId, by });
    return ok();
  }

  const changed = () => refuse(409, "This workflow changed. Check it again.");

  // The pull request misses commits of the work, and the owner says that it is right.
  function accept({ dismissed, id, local, state }: Run, head: string) {
    if (dismissed || state.kind !== "waiting" || state.head !== head)
      return changed();
    workflows.change(id, {
      state: resumedState("open"),
      // As with Resume, the owner looked at it.
      restored: undefined,
      local: { ...local, accepted: head },
    });
    return ok();
  }

  // What the owner does when who fixes the findings ended without every answer.
  function goOnWithout(
    id: string,
    request: Extract<WorkflowRequest, { type: "resend" | "anyway" }>,
  ) {
    const run = workflows.run(id)!;
    const { send, type } = request;
    if ("head" in request && request.head) return accept(run, request.head);
    const { dismissed, state } = run;
    const { sends = [], ...local } = run.local ?? {};
    const findings = stores.local.findings(id);
    const open = unansweredIn(findings, local);
    if (
      dismissed ||
      state.kind !== "waiting" ||
      state.step !== "fix" ||
      !state.you ||
      !open.length ||
      sends.at(-1)?.requestId !== send
    )
      return changed();
    const at = new Date().toISOString();
    if (type === "anyway") {
      const secret = secretNote(countFindings(findings));
      if (secret) return refuse(409, secret);
    }
    workflows.change(id, {
      state: resumedState("fix"),
      // As with Resume, the owner looked at it.
      restored: undefined,
      local:
        type === "anyway"
          ? { ...local, sends, anyway: at }
          : {
              ...local,
              sends: [
                ...sends,
                {
                  ...{ requestId: randomUUID(), at, commit: local.commit! },
                  findings: open.map((f) => f.id),
                },
              ],
            },
    });
    return ok();
  }

  // The owner replaced the secret, also when the task is over.
  function setReplaced(id: string, finding: string) {
    const known = stores.local.findings(id).find((f) => f.id === finding);
    if (!known?.secret || known.replacedAt) return changed();
    stores.local.replaced(finding);
    return ok();
  }

  // The reviewers in Ducky that did not send their review, and whose agent does not work.
  // After a restore, only its tool can know that agent.
  async function idleReviewers({ id, next, reviews = {} }: Run) {
    const catalog = await directory();
    const sent = sentTo(id);
    const idle = new Set<string>();
    for (const { orchestrator, requestId } of next.review ?? []) {
      if (sent.has(requestId)) continue;
      const record = projects.assignment(requestId);
      const works = silent(catalog, orchestrator)
        ? !reviews[requestId]?.end
        : record
          ? isAtWork(await turnOf(record, catalog))
          : catalog.agents.some(
              (a) =>
                a.launchId === requestId &&
                ["running", "waiting"].includes(a.status),
            );
      if (!works) idle.add(requestId);
    }
    return idle;
  }

  // They start again, as new launches.
  function renewReviewers(
    { id, reviews = {}, ...run }: Run,
    idle: Set<string>,
  ) {
    const { checks, late, next, rules = {}, skipped } = run;
    const renewed = new Map([...idle].map((r) => [r, randomUUID()] as const));
    if (!renewed.size) return;
    const now = (requestId: string) => renewed.get(requestId) ?? requestId;
    const byLaunch = <T>(record: Record<string, T>) =>
      Object.fromEntries(
        Object.entries(record).map(([key, value]) => [now(key), value]),
      );
    workflows.change(id, {
      next: {
        ...next,
        review: next.review!.map((r) => ({
          ...r,
          requestId: now(r.requestId),
        })),
      },
      reviews: Object.fromEntries(
        Object.entries(reviews).filter(([key]) => !renewed.has(key)),
      ),
      rules: byLaunch(rules),
      late: late?.map(now),
      skipped: skipped && {
        ...skipped,
        reasons: byLaunch(skipped.reasons),
        anyway: skipped.anyway?.map(now),
      },
      // The check that asked for a proof still names its reviewer.
      ...(checks && {
        checks: checks.map((check) =>
          check.answer?.reviewer
            ? {
                ...check,
                answer: {
                  ...check.answer,
                  reviewer: now(check.answer.reviewer),
                },
              }
            : check,
        ),
      }),
    });
  }

  // Sends what the owner wrote to a blocked agent, at the next check.
  function answerBlocked(
    id: string,
    {
      answers,
      block: seen,
    }: Pick<Extract<WorkflowRequest, { type: "answer" }>, "answers" | "block">,
    talk?: true,
  ) {
    const run = workAt(stores, id)!;
    const block = askingBlock(run)?.block;
    if (block?.id !== seen) return changed();
    const asked = block.answer?.answers ?? [];
    // One text can answer everything.
    if (answers.length > 1 && answers.length !== asked.length) return changed();
    const each = answers.length === asked.length ? answers : undefined;
    const event: BlockEvent = {
      ...{ kind: "sent", at: new Date().toISOString(), by: "you" },
      text: each
        ? inOneMessage(
            each.map((text, i) => ({
              question: asked[i].question,
              text,
              by: isOfOwner(block, i, { answers }) ? undefined : "lead",
            })),
          )
        : answers[0],
      ...{ answers: each, requestId: randomUUID(), talk },
    };
    changeBlock(
      stores,
      id,
      block,
      { ...block, events: [...block.events, event] },
      // As with Resume, the owner looked at it.
      {
        state: resumedState(placeOf(block, !!run.next.local)),
        restored: undefined,
      },
    );
    return ok();
  }

  // What the owner does with the last check, instead of merging.
  function answerCheck(
    run: Run,
    request:
      | Extract<WorkflowRequest, { type: "reply" | "recheck" }>
      | {
          type: "replace";
          check: string;
          answer: NonNullable<Check["answer"]>;
        },
    talk?: true,
  ) {
    const last = lastCheck(run);
    const state = last && checkState(last);
    if (
      run.dismissed ||
      run.state.kind !== "ready" ||
      last?.requestId !== request.check ||
      !(state?.kind === "merge" || state?.kind === "asks")
    )
      return changed();
    const at = new Date().toISOString();
    const event: CheckEvent =
      request.type === "reply"
        ? {
            ...{ kind: "sent", at, to: "author", requestId: randomUUID() },
            ...{ text: request.text, talk },
          }
        : {
            ...{ kind: "again", at, talk },
            text: request.type === "recheck" ? request.text : undefined,
          };
    const unsure = run.unsure?.filter((step) => step !== "final");
    const more = {
      ...{ state: resumedState("final"), seen: undefined },
      // CI can run again for the same commit, and has its whole time again.
      seenHead: undefined,
      // As with Resume, the owner looked at it.
      unsure: unsure?.length ? unsure : undefined,
    };
    // Nobody checks the same commit again. The new answer counts from now, as any other.
    const replaced: Check | undefined =
      request.type === "replace"
        ? {
            ...{ requestId: randomUUID(), head: last.head, base: last.base },
            ...{ at, answer: { ...request.answer, at }, events: [] },
          }
        : undefined;
    return workflows.note(run.id, last, event, more, replaced)
      ? ok()
      : changed();
  }

  // The owner tried what only they can check, also when the task is over.
  const setTried = (run: Run, check: string) =>
    toTryOf(run) && lastCheck(run)!.requestId === check
      ? (workflows.setTried(run.id, check), ok())
      : changed();

  // Starts a reviewer that a rule skipped: with the others, or after they ended.
  function startAnyway(id: string, requestId: string) {
    const run = workflows.run(id)!;
    const { late, next, result, rules, skipped, state } = run;
    if (!skipped?.reasons[requestId] || !canReview(run)) return changed();
    const last = lastCheck(run);
    const check = last && checkState(last);
    const without = <T>({ [requestId]: _, ...others }: Record<string, T>) =>
      others;
    const over =
      !!result ||
      state.kind === "ready" ||
      ["fix", "final"].includes(state.step) ||
      // The state can be older than the start, after a crash.
      (!late &&
        !!next.fix &&
        (next.local
          ? !!run.local?.sends?.length
          : !!wasStarted("fix", next.fix.requestId)));
    const waiting = late?.filter((r) => !over || !wasStarted("review", r));
    const more: Partial<Run> = {
      rules: without(rules ?? {}),
      skipped: {
        commit: skipped.commit,
        reasons: without(skipped.reasons),
        anyway: [...(skipped.anyway ?? []), requestId],
      },
      ...((over || late) && { late: [...(waiting ?? []), requestId] }),
      ...(over && {
        ...{ state: resumedState("review"), result: undefined },
        ...{ seen: undefined, seenHead: undefined },
      }),
    };
    // What the owner wrote still goes to the author. Any other answer is from before this
    // review, so another check follows it.
    const unsent =
      check?.kind === "sent" &&
      check.text !== undefined &&
      !wasStarted("final", check.requestId);
    if (last && !unsent && !["again", "outdated"].includes(check!.kind)) {
      const at = new Date().toISOString();
      workflows.note(id, last, { kind: "again", at }, more);
    } else workflows.change(id, more);
    return ok();
  }

  return {
    turnOf,
    // Also for the design of a task, which comes before its workflow.
    ...{ start, launchFor, talking, returns },
    async tick(listed: typeof directory) {
      const list = workflows
        .runs()
        .filter((run) => !run.dismissed || goingOn(run).length);
      const ends = ending.open();
      const unread = () =>
        process.stderr.write("Ducky could not check a result.\n");
      await Promise.all(
        ends.rest.map(({ id }) =>
          alone("workflow " + id, () => ending.look(id)).catch(unread),
        ),
      );
      const open = openDesigns(stores).filter(mayAsk);
      if (
        !list.length &&
        !open.length &&
        !ends.moves.length &&
        !talking.hasUnsettled()
      )
        return;
      // Also confirms the launches whose agent a tool lists late.
      const { catalog } = await catalogAndAgents(listed);
      const lookHere = lookingHere();
      const awake = await woken(list, lookHere);
      await Promise.all([
        ...open.map(({ build, id }) =>
          alone("workflow " + build.requestId, async () => {
            const design = designs.get(id);
            if (design) await advanceDesign(design, catalog);
          }),
        ),
        ...list.map(({ id }) =>
          alone("workflow " + id, async () => {
            const run = workflows.run(id);
            if (!run) return;
            if (goingOn(run).length) await followReviewers(run, catalog);
            // Its agent found nothing to change, or waits for the owner.
            if (run.dismissed || ending.holds(id) || isPaused(run)) return;
            await talking
              .first(...([run, offAt("final"), catalog, Date.now()] as const))
              .catch(() => {});
            await (run.state.kind === "waiting" || awake.has(id)
              ? advance(run, catalog)
              : retire(run, lookHere).catch(() => {}));
          }),
        ),
      ]);
      await Promise.all(
        ends.moves.map(({ id }) =>
          alone("workflow " + id, () =>
            ending.advance(id, catalog, Date.now()),
          ).catch(unread),
        ),
      );
      noteWaiting(catalog);
      // Last, because a step still needs to know how the turn of its message ended.
      await talking.settle(catalog);
    },
    completions: ending,
    asksInTask,
    startTalk: talking.byOwner,
    // Continues a stopped workflow, and tells the agent that stopped to go on. The owner
    // asked for it in the conversation of the task.
    startAgain: (id: string) =>
      alone("workflow " + id, async () => {
        const run = workflows.run(id)!;
        const idle = run.next.local && (await idleReviewers(run));
        return resume(run, undefined, idle, true);
      }),
    // Puts another answer in the place of the last one of the final check. The owner asked
    // for it in the conversation of the task.
    replaceAnswer(
      id: string,
      check: string,
      answer: NonNullable<Check["answer"]>,
    ) {
      const run = workflows.run(id);
      return run
        ? answerCheck(run, { type: "replace", check, answer }, true)
        : changed();
    },
    // With `talk`, the owner asked for it in the conversation of the task.
    handle(request: Exclude<WorkflowRequest, WorkEdit>, talk?: true) {
      if (request.type === "answering") return setAnswering(request);
      if (request.type === "approving") return setApproving(request);
      if ("sourceId" in request) return setMerging(request);
      const { id, type } = request;
      const run = workflows.run(id);
      // It can still be at its design.
      if (type === "answer" && workAt(stores, id))
        return alone("workflow " + id, async () =>
          workAt(stores, id) ? answerBlocked(id, request, talk) : changed(),
        );
      if (!run) return refuse(404, "This workflow is no longer available.");
      if (type === "resume")
        return run.next.local
          ? alone("workflow " + id, async () => {
              const now = workflows.run(id)!;
              return resume(now, request.at, await idleReviewers(now));
            })
          : resume(run, request.at);
      if (type === "done")
        return alone("workflow " + id, async () =>
          endHere(workflows.run(id)!, "you"),
        );
      if (type === "replaced") return setReplaced(id, request.finding);
      if (type === "resend" || type === "anyway")
        return alone("workflow " + id, async () => goOnWithout(id, request));
      // After a check that runs, which knows nothing of it and could start a merge.
      if (type === "review")
        return alone("workflow " + id, async () =>
          startAnyway(id, request.requestId),
        );
      if (request.type === "tried") return setTried(run, request.check);
      if ("check" in request) return answerCheck(run, request, talk);
      if (run.dismissed) return ok();
      const shown = showRun(run);
      if (type === "stop" ? !canStop(shown) : run.state.kind === "waiting")
        return changed();
      if (run.state.kind === "waiting")
        workflows.change(id, {
          state: withTime(stop(run.state.step, "You stopped it.")),
          dismissed: true,
        });
      else if (type === "dismiss" && isWatching(shown)) workflows.see(id);
      else workflows.dismiss(id);
      return ok();
    },
  };
}

export type WorkflowEngine = ReturnType<typeof createWorkflows>;
