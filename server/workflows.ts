import {
  pausedReason,
  resumedAt,
  toolOff,
  usesTool,
} from "../shared/services.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { botsOf } from "../shared/bots.ts";
import {
  checkState,
  fillCheck,
  fillMissing,
  lastCheck,
  mayMerge,
} from "../shared/final.ts";
import { isBeingFixed, openThreads } from "../shared/findings.ts";
import { holdsMerges } from "../shared/health.ts";
import {
  isLaunchBranch,
  justLaunched,
  launchBranch,
} from "../shared/launch.ts";
import { agentOf, endOf, hasRested, launchesOn } from "../shared/launches.ts";
import { limitsOf, reviewersName } from "../shared/limits.ts";
import { pausedNote, planDays } from "../shared/plans.ts";
import { alwaysNote, alwaysReviews, whySkipped } from "../shared/rules.ts";
import {
  askingBlock,
  blockState,
  openBlock,
  chiefOf,
  noChief,
  placeOf,
} from "../shared/blocked.ts";
import { type BlockedStep, type BlockEvent } from "../shared/schema/blocks.ts";
import { type Check, type CheckEvent } from "../shared/schema/checks.ts";
import {
  conflictLimit,
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import {
  author,
  stepId,
  type Result,
  type Reviewed,
  type Run,
  type RunState,
  type StepId,
  type TriggerId,
  type WorkflowRequest,
} from "../shared/schema/workflows.ts";
import {
  botsAt,
  opensItself,
  pullMerged,
  canResume,
  canReview,
  canStop,
  fillBlanks,
  fillBranch,
  isWatching,
  misfit,
  removeFirst,
  restoredReason,
  reviewersOfRun,
  resumedState,
  showRun,
  workersAt,
  handlesConflicts,
  letsMerge,
  triggers,
  unresolved,
  workflowOf,
  useAt,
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
import { whyOwner } from "./blocks.ts";
import { type Worktrees } from "./git.ts";
import { launch, noDefaultBranch, type Planning } from "./launch.ts";
import { hashOf } from "./leads.ts";
import {
  accessTo,
  hiddenIn,
  seenBy,
  type Access,
  type Hidden,
} from "./linked.ts";
import {
  notInDucky,
  toolErrors,
  uncheckedGitHub,
  uncheckedTools,
} from "./messages.ts";
import {
  describeAgents,
  type Catalog,
  type Directory,
} from "./orchestrators/index.ts";
import { nothingToSend, publish } from "./publish.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import {
  heldUntil,
  openingOf,
  silent,
  toStart,
  type Held,
  type Launcher,
  type Slots,
  withOwner,
} from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { takesBots } from "./team.ts";
import { stop, wait } from "./turns.ts";
import { createUnblock } from "./unblock.ts";
import { alone } from "./worktrees.ts";

// What became of the agent of a step.
export type Turn =
  // The step was never started.
  | { kind: "none" }
  // Or it may work, or it did not start yet. `unread` when its tool does not answer.
  | { kind: "working"; note?: string; unread?: true }
  // `rested` once GitHub has had the time to show its work.
  | { kind: "done"; rested: boolean }
  // It is at rest, and its tool cannot tell how it ended.
  | { kind: "unsure"; rested: boolean; note: string }
  // It will not finish the step. `gone` when its tool does not have it any more.
  // `hidden` when that tool shows nothing of the project now, and then `gone` only if the
  // agent was at rest before.
  | { kind: "lost"; reason: string; gone?: true; hidden?: Hidden };

// Why nothing can be known about a project.
type Doubt = { kind: Exclude<Access["kind"], "ready">; reason: string };

// A reviewer, with the name of its bot. One that the owner started has no request.
type Review = {
  name: string;
  posts: boolean;
  requestId?: string;
  turn: Turn;
};

export type Pull = {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  // Absent once it ended.
  branch?: string;
  head?: string;
  draft?: boolean;
  // Absent while GitHub has not decided.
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

// "unread" when GitHub did not answer.
export type Facts = {
  now: number;
  // When its project went on after its last pause, or now while it is paused.
  resumed?: number;
  project?: Doubt;
  // For the conflicts, the turn of the latest fix, unless it is over. For the final
  // check, the one of the last agent that it started.
  turns: Record<Exclude<StepId, "review">, Turn>;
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
  // and the Chief of Staff can answer the agent.
  work?: "some" | "none" | "unread";
  // Only with a final check, once the pull request is open.
  final?: Pick<
    FinalFacts,
    "seenAt" | "merges" | "mergedAt" | "heldAt" | "fixing"
  >;
};

// `blocked` when only the end of its agent keeps the step from going on, so that the Chief
// of Staff can answer it. No run keeps it.
type Blockable = { blocked?: BlockedStep };

export type Waiting = Extract<RunState, { kind: "waiting" }> & Blockable;

export type Stopped = Omit<Extract<RunState, { kind: "stopped" }>, "at"> &
  Blockable;

type Ready = Omit<Extract<RunState, { kind: "ready" }>, "at">;

// When it ends, `advance` says when.
export type Next = Waiting | Stopped | Ready;

export type Decision =
  | Next
  | { kind: "start"; step: "open" }
  | {
      kind: "start";
      step: Exclude<TriggerId, "final">;
      pull: Pull;
      findings: number[];
    }
  // What the final check needs next.
  | { kind: "check" | "send" | "merge"; pull: Pull }
  | ({ kind: "note"; event: CheckEvent } & Blockable)
  // It is ready, and nothing changed.
  | { kind: "same" }
  // The owner merged or closed the pull request, so nothing is left to do.
  | { kind: "over"; step: StepId; reason: string };

// With what the steps ended with, once they did.
type Decided = { decision: Decision; result?: Result };

// Nothing could be checked, so what waits for the owner still does.
const still = ({ state }: Pick<Run, "state">, step: StepId, note?: string) =>
  wait(
    step,
    note,
    state.kind === "waiting" && state.step === step ? state.you : undefined,
  );

// Since when this step waits for a place, and what held it back.
const queueAt = ({ state }: Run, step: StepId) =>
  state.kind === "waiting" && state.step === step ? state.queue : undefined;

// What a step waits for or stops with, when its agent ended its turn as it should.
const blockedAt = <T extends Next>(
  step: BlockedStep,
  { kind }: Turn,
  next: T,
): T => (kind === "done" ? { ...next, blocked: step } : next);

function withTime(next: Next): RunState {
  if (next.kind === "ready") return { ...next, at: new Date().toISOString() };
  const { blocked: _, ...state } = next;
  return state.kind === "waiting"
    ? state
    : { ...state, at: new Date().toISOString() };
}

const github = "Ducky cannot check GitHub.";

const git = "Ducky cannot check Git.";

const noWork =
  "The agent has no work to send. Read its answer, or open the pull request.";

// Its project cannot be used now. Nothing of the workflow is lost meanwhile.
const withoutProject = (
  run: Run,
  step: StepId,
  kind: "silent" | "checking" | "missing",
  reason: string,
): Waiting =>
  kind === "silent"
    ? still(run, step, reason)
    : {
        ...still(
          run,
          step,
          reason +
            (kind === "checking"
              ? " Ducky checks again, then the workflow continues by itself."
              : " Then the workflow continues by itself."),
        ),
        project: kind,
      };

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

// Where to read the reviews that are not on GitHub.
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

const isStarted = ({ turn }: Review) => turn.kind !== "none";

const hasEnded = ({ kind }: Turn) => kind === "done" || kind === "unsure";

// What still holds the reviewers that were started. Undefined once they all ended.
function reviewing(run: Run, reviews: Review[]) {
  const held = reviews.flatMap(({ name, turn }) => {
    const next = pending(run, "review", turn);
    if (!next) return [];
    // A tool that does not answer is not about this reviewer.
    if (
      next.kind === "waiting" &&
      (!next.note || "unread" in turn || "hidden" in turn)
    )
      return next;
    return next.kind === "waiting"
      ? { ...next, note: `${name}: ${next.note}` }
      : { ...next, reason: `${name}: ${next.reason}` };
  });
  const waiting = held.filter((next) => next.kind === "waiting");
  return (
    held.find((next) => next.kind === "stopped") ??
    // The owner is asked only when no other reviewer goes on.
    waiting.find((next) => !next.you && next.note) ??
    waiting.find((next) => !next.you) ??
    waiting[0]
  );
}

// What a late reviewer waits for, so that it reads a commit that stays.
function beforeLate(run: Run, { fixing, turns }: Facts): Next | undefined {
  const step = "review";
  for (const [turn, does] of [
    [turns.fix, "fixes the findings"],
    [turns.code, "wrote the code"],
    [turns.final, "does the final check"],
  ] as const) {
    if (turn.kind === "working")
      return wait(
        step,
        turn.unread ? turn.note : `The agent that ${does} is working.`,
      );
    if (turn.kind === "lost" && turn.hidden && !turn.gone)
      return withoutProject(run, step, turn.hidden.kind, turn.hidden.reason);
  }
  if (fixing) return wait(step, "An agent is fixing this pull request.");
  // It ended before, and its agent can do other work since.
  if (turns.fix.kind === "none" || run.done?.includes("fix")) return;
  return (
    pending(run, "fix", turns.fix) ??
    ("rested" in turns.fix && !turns.fix.rested ? wait(step) : undefined)
  );
}

// What still holds a step whose agent was started. Undefined once it ended.
function pending(run: Run, step: StepId, turn: Turn) {
  const { state } = run;
  if (turn.kind === "working")
    return turn.unread
      ? // A draft waits for the owner in the step before.
        still(run, state.kind === "waiting" ? state.step : step, turn.note)
      : wait(step, turn.note);
  if (turn.kind === "lost")
    return turn.hidden
      ? withoutProject(run, step, turn.hidden.kind, turn.hidden.reason)
      : stop(step, turn.reason);
  if (turn.kind === "unsure")
    return turn.rested
      ? wait(step, turn.note, true)
      : still(run, step, turn.note);
}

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
  if (!pull.base) return still(run, step, github);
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
  if (!pull.base) return wait(step, github);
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
  { final, now, turns }: Facts,
  pull: Pull,
  ready: Decision,
): { decision: Decision; working?: true } {
  const step = "final";
  const next = decideFinal(run, {
    ...{ now, ...final! },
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
        ? still(run, at, github)
        : next.final
          ? { kind: "same" }
          : wait(at, github),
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
  if (unclear === "unread")
    return only(ready ? { kind: "same" } : still(run, at, git));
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
  const line: Decision = result
    ? { kind: "ready", ...result, ...(solved && { solved }) }
    : follow(run, facts);
  const reached = line.kind === "ready" ? endOfSteps(line) : undefined;
  const ended: Decision = ready && !last ? { kind: "same" } : line;
  const final =
    reached && next.final && pull && facts.final
      ? finish(run, facts, pull, ended)
      : undefined;
  const found =
    next.conflicts &&
    pull &&
    // An agent of the final check ends first, and that check waits for GitHub itself.
    !final?.working &&
    !(final && pull.conflicts === undefined) &&
    // Never between two reviews.
    (reached ||
      (line.kind === "start" &&
        line.step === "review" &&
        !facts.reviews.some(isStarted)))
      ? solve(run, facts, pull)
      : undefined;
  return {
    decision: found ?? final?.decision ?? ended,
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
        : wait("review", github))
    );
  }
  if (turns.fix.kind !== "none" && !(run.late && facts.fixAsked)) {
    const held = pending(run, "fix", turns.fix);
    if (held) return held;
    if (turns.fix.kind === "done" && !turns.fix.rested) return wait("fix");
    if (!findings || findings === "unread") return wait("fix", github);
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
        : wait(step, github);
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
    if (!pull || !findings || findings === "unread") return wait(step, github);
    if (findings.head !== reviewed) return moved;
    const { open } = findings;
    // GitHub can show a new comment late. With several reviewers, those of one do not
    // say that the others arrived.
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
          "The review that you started has no open finding on GitHub. Read the answer of its agent.",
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
  const held = !(pull && past) && pending(run, step, code);
  if (held) return held;
  if (!pull) {
    // Its agent opens the pull request itself, and GitHub can show it late. Without this
    // wait, Ducky would ask for another one.
    if (opensItself(run) && !asked && "rested" in code && !code.rested)
      return wait("open");
    if (!next.open || asked) {
      // GitHub can show a new pull request late. While the owner is asked, nothing
      // happened since.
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

// What a workflow starts, and what only that start knows.
export type Starting = {
  step: StepId;
  requestId: string;
  orchestrator: OrchestratorId;
  // The agent that gets a message, instead of a new agent.
  agentId?: string;
  launcher: Launcher;
  // Absent for a blocked agent, whose start reads nothing from GitHub.
  readsGitHub?: true;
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
) {
  const { bots, checks, designs, limits, merges, plans, projects } = stores;
  const { workflows } = stores;

  const reviewerOf = ({
    bot,
    comments,
  }: Pick<ApprovedLaunch, "bot" | "comments">) => ({
    name: bots.list().find((b) => b.id === bot?.id)?.name ?? "A reviewer",
    posts: !!comments,
  });

  // When the default branch or the limit of GitHub last held back each workflow. That time
  // does not count as a wait that lasts too long.
  const heldAt = new Map<string, number>();

  const unchecked = () => uncheckedGitHub(services);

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
    if (status === "waiting") return working("The agent has a question.");
    if (existingAgentId && updatedAt === record.previousUpdate)
      return justLaunched(record) ? working() : unconfirmed;
    if (status === "failed") return lost("The agent failed.");
    const end = Math.max(Date.parse(createdAt), Date.parse(updatedAt));
    const rested = hasRested(end);
    // It can be at rest for a moment before it reads a message.
    if (existingAgentId && Date.now() - Date.parse(createdAt) < settling)
      return working();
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
      // The owner can archive it, and GitHub has what it did.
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
  async function branchesFor({ id }: Run, sourceId: string): Promise<string[]> {
    const asked = launchBranch(id);
    const found = await services.git.branchesOf(sourceId, asked);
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
    { id }: Run,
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
        git.beyondOrigin(path, tree.head),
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
    const known = { saved: workflows.list(), runs: [] };
    return (
      letsMerge(sourceId, {
        bots: bots.list(),
        workflows: { ...known, merging: checks.merging() },
      }) && mayMerge(checks.mergingOf(sourceId), at)
    );
  };

  // Whether an agent works on the branch, whoever started it.
  const fixing = (pull: { number: number; url: string }, catalog: Catalog) =>
    isBeingFixed(pull, {
      ...{ agents: catalog.agents, errors: toolErrors(catalog) },
      ...{ projects: projects.list(), assignments: projects.allAssignments() },
    });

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
    [turns.code, turns.open, turns.fix, facts.reviews] = await Promise.all([
      turn("code", projects.assignment(run.id)),
      turn("open", openingOf(run, projects)),
      turn("fix", of(next.fix)),
      Promise.all(
        reviewers.map(async ({ requestId, ...reviewer }) => ({
          ...{ ...reviewerOf(reviewer), requestId },
          turn: await turnOf(
            projects.assignment(requestId),
            catalog,
            // Older runs had only one reviewer.
            run.done?.includes("review") ||
              run.reviews?.[requestId]?.end === "done",
          ),
        })),
      ),
    ]);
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
      answered?.kind === "sent"
        ? projects.assignment(answered.requestId)
        : undefined;
    const replied = reply && (await turnOf(reply, catalog));
    if (replied && block!.step !== "final") turns[block!.step] = replied;
    if (turns.code.kind === "none")
      turns.code = { kind: "lost", reason: "Its agent was never started." };
    const { repository } = project;
    const writer = turns.open.kind === "none" ? turns.code : turns.open;
    if (
      run.pull ||
      hasEnded(writer) ||
      (writer.kind === "lost" && (writer.gone || writer.hidden || run.resumed))
    ) {
      const names = await branchesFor(run, project.sourceId).catch(
        () => "unread" as const,
      );
      if (names === "unread" || names.length > 1) facts.unclear = names;
      else [facts.branch] = names;
      facts.pull = await readPull(run, repository, facts.branch).catch(
        () => "unread" as const,
      );
    }
    const { pull } = facts;
    if (pull && pull !== "unread" && pull.branch) facts.branch = pull.branch;
    if (
      !next.open &&
      !pull &&
      turns.code.kind === "done" &&
      (openBlock(run) || !whyOwner(stores, run))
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
    if (next.final && pull && pull !== "unread" && pull.state === "OPEN") {
      turns.final =
        replied && block!.step === "final"
          ? replied
          : await turnOf(finalLaunch(run), catalog);
      facts.final = {
        // The time for CI begins once the commit can be checked.
        seenAt:
          run.seenHead?.commit === pull.head && !pull.draft && !pull.conflicts
            ? Date.parse(run.seenHead!.at)
            : facts.now,
        merges: merging(run, project.sourceId),
        mergedAt: merges.lastAt(repository),
        heldAt: Math.max(heldAt.get(run.id) ?? 0, resumedAt(project)),
        fixing: fixing(pull, catalog),
      };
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

  const catalogAndAgents = async (tools?: "every") => {
    const catalog = await directory(tools);
    return { catalog, ...(await linkedAgents(catalog)) };
  };

  // The launch or the message of a step is the only proof that it started.
  const wasStarted = (step: "open" | TriggerId, requestId: string) =>
    step === "open"
      ? projects.publication(requestId)
      : projects.assignment(requestId);

  // The approved launches of a step that did not start yet. A fix of conflicts takes
  // its next ID.
  function approvedFor(
    run: Run,
    step: Exclude<TriggerId, "final">,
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

  // What only the agent of a final check gets, so nothing that Ducky keeps holds it: a
  // new key, or what is missing.
  function fillFinal(runId: string, requestId: string, prompt: string) {
    const last = lastCheck(workflows.run(runId)!)!;
    if (last.requestId === requestId) {
      const key = randomBytes(32).toString("base64url");
      checks.saveKey(requestId, hashOf(key));
      return fillCheck(prompt, address(), key);
    }
    const state = checkState(last);
    return fillMissing(
      prompt,
      state.kind === "sent" && state.text !== undefined
        ? { by: "owner", text: state.text }
        : { by: "check", text: last.answer!.reason },
    );
  }

  // Every start of a workflow, for a step or for a blocked agent, with the same limits.
  async function start(
    run: Run,
    starting: Starting,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const { agentId, launcher, orchestrator, requestId, step } = starting;
    const { begin, hold, off, wasStarted } = starting;
    const isLimited = () => starting.readsGitHub && services.points.held();
    const message = agentId !== undefined;
    const tool = orchestratorNames[orchestrator];
    const seen = seenIn(run.projectId, catalog);
    if (message ? seen.errors.length : silent(catalog, orchestrator))
      return hold(
        message ? uncheckedTools(seen) : `Ducky cannot check ${tool}.`,
      );
    const linked = projects.list().find((p) => p.id === run.projectId);
    if (linked && !message && !usesTool(linked, orchestrator))
      return wait(step, toolOff(orchestrator), true);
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
    if (!message) {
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
      const now = workflows.run(run.id);
      return (
        late ??
        (now && !now.dismissed && now.state.kind !== "stopped"
          ? undefined
          : "This workflow was stopped.")
      );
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
      // Everything is on GitHub, so the pull request may be opening by hand.
      if (status === 409 && error === nothingToSend)
        return {
          ...wait(step, noWork, true),
          blocked: "code",
        };
      // It is missing once an origin was added again.
      if (error === noDefaultBranch) return wait(step, error, true);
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
      { ...how, planned: true, approvedBot: true },
    );

  function startStep(
    run: Run,
    decision:
      | Extract<Decision, { kind: "start" }>
      | { step: "final"; pull: Pull; findings: number[] },
    // Absent for the message that asks for the pull request.
    approved: ApprovedLaunch | undefined,
    branch: string,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const { step } = decision;
    const code = projects.assignment(run.id)!;
    const message = !approved?.bot;
    const { requestId } = approved ?? run.next.open!;
    const { orchestrator } = approved ?? code;
    const send = (gate: () => string | undefined) => {
      const agentId = code.agentId!;
      return publish(
        services,
        projects,
        () => catalogAndAgents("every"),
        {
          ...{ requestId, agentId, draft: false },
          updatedAt: catalog.agents.find((a) => a.id === agentId)?.updatedAt,
          prompt: fillBranch(run.next.open!.prompt, run.id, branch),
        },
        {
          ...{ projectId: run.projectId, tool: orchestrator },
          ...{ branch, gate },
        },
      );
    };
    const starting: Starting = {
      ...{ step, requestId, orchestrator, readsGitHub: true },
      agentId: message ? (code.agentId ?? "") : undefined,
      launcher: approved?.bot && withOwner(run, requestId, approved),
      // Only the switch of the project asks for the owner there.
      hold: (note) =>
        step === "conflicts" || step === "final"
          ? wait(step, note)
          : still(run, step, note),
      off: (sourceId) => whyOff(sourceId, step),
      wasStarted: () => !!wasStarted(step, requestId),
      begin(gate) {
        if (decision.step === "open") return send(gate);
        const { findings, pull } = decision;
        const known = { prNumber: pull.number, revision: pull.head! };
        const request: ApprovedLaunch = {
          ...approved!,
          ...known,
          existingAgentId: message ? code.agentId : undefined,
          prompt: fillBranch(
            fillBlanks(approved!.prompt, { ...known, findings }),
            run.id,
            branch,
          ),
        };
        return launchFor(catalog, request, {
          ...{ gate, workflow: run.id, branch, sending: findings },
          baseRevision: step === "conflicts" ? pull.base : undefined,
          fill:
            step === "final"
              ? (prompt) => fillFinal(run.id, requestId, prompt)
              : undefined,
        });
      },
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

  // Which reviewers this commit does not need. Undefined when GitHub has another one now,
  // or gives no answer until its limit ends. Without an answer about every file, all of
  // them review.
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
      return services.points.held() ? undefined : { commit, reasons: {} };
    }
  }

  // All the reviewers start now, as far as there is room.
  async function startReviews(
    run: Run,
    decision: Extract<Decision, { kind: "start" }>,
    { branch, reviews }: Facts,
    catalog: Catalog,
    checkedAt: number,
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
      const next = await startStep(
        ...([run, decision, approved] as const),
        ...([branch!, catalog, checkedAt] as const),
      );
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
    const byDucky = event.by === "ducky";
    const reason = byDucky ? "Ducky merged the pull request." : pullMerged;
    const state = withTime(stop("final", reason));
    const more = { state, dismissed: true, seen: undefined } as const;
    if (workflows.note(run.id, lastCheck(run)!, event, more) && byDucky)
      merged();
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

  const unblock = createUnblock(services, stores, {
    ...{ launchFor, start, turnOf, address },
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

  async function advance(run: Run, catalog: Catalog) {
    const checkedAt = Date.now();
    const facts = await readFacts(run, catalog);
    // The time until GitHub answers again does not count as a wait that lasts too long.
    if (services.points.held()) heldAt.set(run.id, checkedAt);
    let { decision, result } = decide(run, facts);
    // Undefined when the workflow goes on as without the Chief of Staff.
    const unblocked = async (decision: Decision) => {
      const next = await unblock(run, decision, facts, catalog, checkedAt);
      run = workflows.run(run.id)!;
      return next;
    };
    const blocked = await unblocked(decision);
    while (!blocked && decision.kind === "note") {
      // Its agent answered, or the owner acted, since this check began.
      if (!workflows.note(run.id, lastCheck(run)!, decision.event)) return;
      run = workflows.run(run.id)!;
      ({ decision, result } = decide(run, facts));
    }
    if (decision.kind === "same") return;
    const pull =
      facts.pull && facts.pull !== "unread"
        ? { number: facts.pull.number, url: facts.pull.url }
        : run.pull;
    // With its pull request open, how the agent that wrote it ended says nothing more.
    const isOver = (id: Exclude<StepId, "review">) => {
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
            next.kind === "waiting" && next.note === github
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
            commit: (facts.pull as Pull).head!,
            at: new Date(facts.final.seenAt).toISOString(),
          },
        }),
        ...{ result, dismissed, seen: undefined },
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
    ) => {
      const next = await startStep(
        run,
        { step: "final", pull, findings: [] },
        { ...step, requestId },
        facts.branch!,
        catalog,
        checkedAt,
      );
      if (next.kind === "stopped") ask(`${failed} ${next.reason}`);
      else change(next);
    };
    // What a crash must not lose. The other starts would pass in front without the queue.
    const atFinal = () =>
      change({ ...wait("final"), queue: queueAt(run, "final") });
    const last = lastCheck(run);
    const state = last && checkState(last);
    switch (decision.kind) {
      case "over": {
        const { pull } = facts;
        const event =
          pull && pull !== "unread" && pull.state === "MERGED"
            ? mergeOf(run, pull.head)
            : undefined;
        if (event) return settleMerged(run, event);
        return change(stop(decision.step, decision.reason), true);
      }
      case "check": {
        const { check } = run.next.final!;
        const { head, into } = decision.pull;
        // Before the start, so that a crash cannot start another one.
        const requestId =
          state?.kind === "checking" ? last!.requestId : randomUUID();
        atFinal();
        workflows.addCheck(run.id, {
          ...{ requestId, head: head!, base: into ?? "", at: now, events: [] },
        });
        return startFinal(
          ...([check, requestId, decision.pull] as const),
          "The final check did not start.",
        );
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
        return startFinal(
          final![sent.to] ?? final!.author,
          sent.requestId,
          decision.pull,
          sent.text === undefined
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
          if (services.points.held()) return change(wait("final", github));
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
                  services.points.held()
                    ? github
                    : "The pull request changed. Ducky checks it again.",
                ),
              );
            // Before the first start, so that a crash cannot change the answer.
            workflows.change(run.id, { skipped });
            run = workflows.run(run.id)!;
          }
          // The owner can also stop it between two starts.
          const { next, failed } = await startReviews(
            run,
            decision,
            facts,
            catalog,
            checkedAt,
          );
          if (failed) reviews[failed] = { end: "failed", at: now };
          return change(next);
        }
        const [approved] =
          decision.step === "open" ? [] : approvedFor(run, decision.step);
        const next = await startStep(
          ...([run, decision, approved] as const),
          ...([facts.branch!, catalog, checkedAt] as const),
        );
        return change(
          (next.kind !== "ready" && (await unblocked(next))) || next,
        );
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

  async function followReviewers({ id }: Run, catalog: Catalog) {
    const run = workflows.run(id)!;
    const reviews = { ...run.reviews };
    for (const { requestId } of goingOn(run)) {
      const turn = await turnOf(projects.assignment(requestId), catalog);
      // An older run, or one that the owner took away, does not speak for it.
      const at =
        run.dismissed || !run.reviews ? undefined : new Date().toISOString();
      const reviewed = reviewedAs(turn, undefined, at);
      if (reviewed) reviews[requestId] = reviewed;
    }
    if (Object.keys(reviews).length > Object.keys(run.reviews ?? {}).length)
      workflows.review(id, reviews);
  }

  // A pull request that ended needs nobody, and neither does its workflow.
  async function retire(run: Run) {
    const { id, checks, pull, projectId, state } = run;
    const project = projects.list().find((p) => p.id === projectId);
    if (!project) return;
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
    if (is("OPEN")) workflows.markClosed(id, false);
    else if (is("MERGED") || state.kind === "ready") workflows.dismiss(id);
    else workflows.markClosed(id, true);
  }

  // The ready workflows whose pull request has conflicts, or a commit that was not
  // checked, in the answer that the pages share. So the others ask GitHub for nothing.
  async function woken(runs: Run[]) {
    const watched = runs.filter(
      ({ next, state }) =>
        state.kind === "ready" && (next.conflicts || next.final),
    );
    if (!watched.length) return new Set<string>();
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
    return new Set(
      watched
        .filter(
          (run) =>
            (run.next.conflicts &&
              urls.has(run.pull?.url.toLowerCase() ?? "")) ||
            needsCheck(run) ||
            // A crash can come between a start and what the run says about it.
            fixesOf(run).length > (run.settled ?? 0),
        )
        .map(({ id }) => id),
    );
  }

  function save({ workflow }: Extract<WorkflowRequest, { type: "save" }>) {
    if (!takesBots(projects, workflow.sourceId)) return refuse(403, notInDucky);
    const { reviewers } = limitsOf(limits.get(), workflow.sourceId);
    const chosen = workersAt("review", workflow).length;
    if (chosen > reviewers)
      return refuse(
        409,
        `“${reviewersName}” is ${reviewers}. ${removeFirst(chosen, reviewers)}`,
      );
    for (const { id } of triggers)
      for (const worker of workersAt(id, workflow)) {
        if (worker === author) continue;
        const bot = botsOf(bots.list(), workflow.sourceId).find(
          (b) => b.id === worker,
        );
        const reason = bot
          ? misfit(id, bot)
          : "This bot is no longer in this project. Choose another one.";
        if (reason) return refuse(409, reason);
      }
    workflows.save(workflow);
    return ok();
  }

  function saveRule({
    sourceId,
    botId,
    rule,
  }: Extract<WorkflowRequest, { type: "rule" }>) {
    if (!takesBots(projects, sourceId)) return refuse(403, notInDucky);
    const workflow = workflowOf(workflows.list(), sourceId);
    const reviewers = botsAt("review", workflow, bots.list());
    const place = reviewers.findIndex((b) => b.id === botId);
    if (rule && place < 0)
      return refuse(409, "This bot does not review in this project any more.");
    if (
      rule &&
      place === alwaysReviews(reviewers.map((b) => useAt("review", b.kind)))
    )
      return refuse(409, alwaysNote(reviewers[place].name));
    if (rule) workflows.saveRule({ sourceId, botId, ...rule });
    else workflows.removeRule(botId);
    return ok();
  }

  // The next check continues it. It decides again from everything that is true then.
  function resume(run: Run, at?: string) {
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
    workflows.resume(id);
    return ok();
  }

  function setMerging({
    sourceId,
    ...request
  }: Extract<WorkflowRequest, { type: "merging" | "guard" }>) {
    if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
    if (request.type === "merging") checks.setMerger(sourceId, request.by);
    else checks.setGuarded(sourceId, request.guarded);
    return ok();
  }

  function setAnswering({
    sourceId,
    by,
  }: Extract<WorkflowRequest, { type: "answering" }>) {
    if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
    const { final } = workflowOf(workflows.list(), sourceId);
    if (by === "lead" && !chiefOf(bots.list(), sourceId, final))
      return refuse(409, noChief);
    checks.setAnswerer(sourceId, by);
    return ok();
  }

  const changed = () => refuse(409, "This workflow changed. Check it again.");

  // Sends what the owner wrote to a blocked agent, at the next check.
  function answerBlocked(
    id: string,
    { block: seen, text }: Extract<WorkflowRequest, { type: "answer" }>,
  ) {
    const run = workflows.run(id)!;
    const block = askingBlock(run)?.block;
    if (block?.id !== seen) return changed();
    const event: BlockEvent = {
      ...{ kind: "sent", at: new Date().toISOString(), by: "you", text },
      requestId: randomUUID(),
    };
    workflows.changeBlock(
      id,
      block,
      { ...block, events: [...block.events, event] },
      // As with Resume, the owner looked at it.
      { state: resumedState(placeOf(block.step)), restored: undefined },
    );
    return ok();
  }

  // What the owner does with the last check, instead of merging.
  function answerCheck(
    run: Run,
    request: Extract<WorkflowRequest, { check: string }>,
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
      request.type === "recheck"
        ? { kind: "again", at }
        : {
            ...{ kind: "sent", at, to: "author", requestId: randomUUID() },
            text: request.text,
          };
    const unsure = run.unsure?.filter((step) => step !== "final");
    workflows.note(run.id, last, event, {
      ...{ state: resumedState("final"), seen: undefined },
      // CI can run again for the same commit, and has its whole time again.
      seenHead: undefined,
      // As with Resume, the owner looked at it.
      unsure: unsure?.length ? unsure : undefined,
    });
    return ok();
  }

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
      (!late && !!next.fix && !!wasStarted("fix", next.fix.requestId));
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
    async tick() {
      const list = workflows
        .runs()
        .filter((run) => !run.dismissed || goingOn(run).length);
      if (!list.length) return;
      // Also confirms the launches whose agent a tool lists late.
      const { catalog } = await catalogAndAgents();
      // Without this answer, the tasks stay ready. The page says what failed.
      const awake = await woken(list).catch(() => new Set<string>());
      await Promise.all(
        list.map(({ id }) =>
          alone("workflow " + id, async () => {
            const run = workflows.run(id);
            if (!run) return;
            if (goingOn(run).length) await followReviewers(run, catalog);
            if (run.dismissed || isPaused(run)) return;
            await (run.state.kind === "waiting" || awake.has(id)
              ? advance(run, catalog)
              : retire(run).catch(() => {}));
          }),
        ),
      );
    },
    handle(request: WorkflowRequest) {
      if (request.type === "save") return save(request);
      if (request.type === "rule") return saveRule(request);
      if (request.type === "answering") return setAnswering(request);
      if ("sourceId" in request) return setMerging(request);
      const { id, type } = request;
      const run = workflows.run(id);
      if (!run) return refuse(404, "This workflow is no longer available.");
      if (type === "resume") return resume(run, request.at);
      // After a check that runs, which knows nothing of it and could start a merge.
      if (type === "review")
        return alone("workflow " + id, async () =>
          startAnyway(id, request.requestId),
        );
      if ("block" in request)
        return alone("workflow " + id, async () => answerBlocked(id, request));
      if ("check" in request) return answerCheck(run, request);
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
