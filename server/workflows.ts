import { botsOf } from "../shared/bots.ts";
import { openThreads } from "../shared/findings.ts";
import { justLaunched, launchBranch } from "../shared/launch.ts";
import { agentOf, endOf, hasRested, launchesOn } from "../shared/launches.ts";
import { planLimits } from "../shared/plans.ts";
import {
  conflictLimit,
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import {
  author,
  stepId,
  type Result,
  type Run,
  type RunState,
  type StepId,
  type TriggerId,
  type WorkflowRequest,
} from "../shared/schema/workflows.ts";
import {
  canResume,
  canStop,
  fillBlanks,
  isWatching,
  misfit,
  showRun,
  handlesConflicts,
  triggers,
  unresolved,
  workflowOf,
} from "../shared/workflows.ts";
import { type Agents } from "./agents.ts";
import { launch, noDefaultBranch, type Planning } from "./launch.ts";
import { accessTo, hiddenIn, type Access, type Hidden } from "./linked.ts";
import { notInDucky, toolErrors, uncheckedTools } from "./messages.ts";
import { hasBranch, type Catalog } from "./orchestrators/index.ts";
import { nothingToSend, publish } from "./publish.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import { openingOf, silent, type Slots } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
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

type Pull = {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  head?: string;
  draft?: boolean;
  // Absent while GitHub has not decided.
  conflicts?: boolean;
  // The commit of its base branch.
  base?: string;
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
  project?: Doubt;
  // For the conflicts, the turn of the latest fix, unless it is over.
  turns: Record<StepId, Turn>;
  // The fixes of conflicts that Ducky started, the latest last.
  fixes?: Fix[];
  // A fix of this commit that the owner started.
  byHand?: "working" | "ended" | Hidden;
  // Absent when there is none.
  pull?: Pull | "unread";
  // The commit that the review is about.
  reviewed?: string;
  // The owner started the review since the workflow stopped.
  reviewedByHand?: true;
  // Ducky already asked for a fix, and it was before that review.
  fixAsked?: boolean;
  // Only once a review, or its fix, ended.
  findings?: Found | "unread";
};

type Waiting = Extract<RunState, { kind: "waiting" }>;

type Stopped = Omit<Extract<RunState, { kind: "stopped" }>, "at">;

type Ready = Omit<Extract<RunState, { kind: "ready" }>, "at">;

// When it ends, `advance` says when.
type Next = Waiting | Stopped | Ready;

export type Decision =
  | Next
  | { kind: "start"; step: "open" }
  | { kind: "start"; step: TriggerId; pull: Pull; findings: number[] }
  // It is ready, and nothing changed.
  | { kind: "same" }
  // The owner merged or closed the pull request, so nothing is left to do.
  | { kind: "over"; step: StepId; reason: string };

// With what the steps ended with, once they did.
type Decided = { decision: Decision; result?: Result };

const wait = (step: StepId, note?: string, you?: true): Waiting => ({
  ...{ kind: "waiting", step, note },
  ...(you && { you }),
});

// Nothing could be checked, so what waits for the owner still does.
const still = ({ state }: Pick<Run, "state">, step: StepId, note?: string) =>
  wait(
    step,
    note,
    state.kind === "waiting" && state.step === step ? state.you : undefined,
  );

const stop = (step: StepId, reason: string): Stopped => ({
  ...{ kind: "stopped", step, reason },
});

const withTime = (next: Next): RunState =>
  next.kind === "waiting" ? next : { ...next, at: new Date().toISOString() };

const github = "Ducky cannot check GitHub.";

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

const undecided =
  "GitHub has not decided if the pull request has conflicts. Ducky waits.";

const goneFrom = (tool: string) => `Its agent is no longer in ${tool}.`;

const outcome = ({ inText, unresolved }: Found) => ({
  kind: "ready" as const,
  // Without a thread, zero would say that the review found nothing.
  open: inText && !unresolved ? undefined : unresolved,
  note: inText
    ? "A review has findings in its text. Read them on the pull request."
    : undefined,
});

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
    return stop(
      step,
      "The conflicts are still there, and the agent pushed nothing. Read its answer.",
    );
  if (!pull.base) return still(run, step, github);
  if (pull.base === base)
    return stop(step, "The conflicts are still there after the fix.");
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
  if (code.kind === "working")
    return wait(
      step,
      code.unread ? code.note : "The agent that wrote the code is working.",
    );
  return { kind: "start", step, pull, findings: [] };
}

const endOfSteps = ({ kind: _, ...result }: Ready): Result => result;

// What a workflow does now. It only reads its arguments.
export function decide(run: Run, facts: Facts): Decided {
  const { createdAt, next, result, settled = 0, state } = run;
  const { fixes = [], project, pull, turns } = facts;
  const ready = state.kind === "ready";
  const at = ready ? "conflicts" : state.step;
  const only = (decision: Decision): Decided => ({ decision, result });
  // Conflicts can come as long as the pull request is open.
  if (
    !result &&
    at !== "conflicts" &&
    facts.now - Date.parse(createdAt) > planLimits.days * 86_400_000
  )
    return only(stop(at, `${planLimits.days} days have passed.`));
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
    return only(ready ? wait(at, github) : still(run, at, github));
  if (pull?.state === "MERGED")
    return only({
      ...{ kind: "over", step: at },
      reason: "The pull request was merged.",
    });
  if (pull?.state === "CLOSED") {
    const reason = `#${pull.number} was closed without a merge.`;
    return only(
      result
        ? { kind: "over", step: at, reason }
        : { ...stop(at, reason), closed: true },
    );
  }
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
  const found =
    next.conflicts &&
    pull &&
    (reached || (line.kind === "start" && line.step === "review"))
      ? solve(run, facts, pull)
      : undefined;
  return {
    decision: found ?? (ready && !last ? { kind: "same" } : line),
    result: reached,
  };
}

// The steps in their order, up to a task that is ready.
function follow(run: Run, facts: Facts): Decision {
  const { next, state } = run;
  const { findings, reviewed, turns } = facts;
  const at = "step" in state ? state.step : "code";
  const pull = facts.pull === "unread" ? undefined : facts.pull;
  if (turns.fix.kind !== "none") {
    const held = pending(run, "fix", turns.fix);
    if (held) return held;
    if (turns.fix.kind === "done" && !turns.fix.rested) return wait("fix");
    if (!findings || findings === "unread") return wait("fix", github);
    return { ...outcome(findings), fixed: true };
  }

  if (turns.review.kind !== "none") {
    const moved = stop(
      at,
      reviewed
        ? "The pull request has new commits since the review started."
        : "Ducky cannot tell which commit the review that you started is about.",
    );
    if (pull && pull.head !== reviewed) return moved;
    const held = pending(run, "review", turns.review);
    if (held) return held;
    if (!facts.reviewedByHand && !next.review?.comments)
      return {
        kind: "ready",
        note: "The review is in the answer of its agent.",
      };
    if (!pull || !findings || findings === "unread") return wait(at, github);
    if (findings.head !== reviewed) return moved;
    const { open } = findings;
    // GitHub can show a new comment late.
    if (!open.length && turns.review.kind === "done" && !turns.review.rested)
      return wait("review");
    // Ducky cannot tell if that review was asked to post its findings.
    if (facts.reviewedByHand && !findings.unresolved && !findings.inText)
      return {
        kind: "ready",
        note: "The review that you started has no open finding on GitHub. Read the answer of its agent.",
      };
    if (!open.length || !next.fix || facts.fixAsked) return outcome(findings);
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
    if (!next.open || asked) {
      // GitHub can show a new pull request late. While the owner is asked, nothing
      // happened since.
      if (
        at === "open" &&
        !("you" in state) &&
        !("rested" in code && code.rested)
      )
        return wait("open");
      return wait(
        "open",
        asked
          ? "The agent opened no pull request. Read its answer."
          : "Choose Open PR.",
        true,
      );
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

// A tool can report an agent at rest just before it records how the turn ended.
const settling = 60_000;

// How long the facts can be trusted. The Mac can also sleep before the start.
const fresh = 60_000;

export function createWorkflows(
  services: Services,
  stores: Stores,
  slots: Slots,
  linkedAgents: Agents["linkedAgents"],
  directory: () => Promise<Catalog>,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  // What the pages share.
  overview: () => Promise<Snapshot>,
) {
  const { bots, projects, workflows } = stores;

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

  // The review and the fix that the owner started since the workflow stopped stand for
  // the steps, so that Ducky starts neither again.
  async function addOwnSteps(
    facts: Facts,
    pull: Pull,
    review: Assignment | undefined,
    fix: Assignment | undefined,
    since: string,
    catalog: Catalog,
  ) {
    const work = {
      ...{ agents: catalog.agents, errors: {} },
      assignments: projects.allAssignments(),
      projects: projects.list(),
    };
    const latest = (profiles: ProfileId[], ...after: (string | undefined)[]) =>
      launchesOn(pull, profiles, work).find(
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
    const reviewing = latest(["reviewer"], since, review?.createdAt);
    if (reviewing) {
      facts.turns.review = await turn(reviewing);
      facts.reviewed = reviewing.revision;
      facts.reviewedByHand = true;
      // A fix that came after it is about its findings.
      if (fix && Date.parse(fix.createdAt) < Date.parse(reviewing.createdAt)) {
        facts.turns.fix = { kind: "none" };
        facts.fixAsked = true;
      }
    }
    const reviewedAt = (reviewing ?? review)?.createdAt;
    const mending = latest(
      ["findings-fixer", "review-fixer"],
      ...[since, reviewedAt, fix?.createdAt],
    );
    if (mending) facts.turns.fix = await turn(mending);
  }

  // Only the branch of this workflow leads to its pull request.
  async function readPull(
    { id, pull }: Run,
    repository: string,
  ): Promise<Pull | undefined> {
    const branch = launchBranch(id);
    let known = pull;
    if (!known) {
      let problem: unknown;
      const found = await services
        .readOutcomes(repository, [branch], (error) => (problem = error))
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
      return { number, url, state };
    }
    if (
      pr.branch !== branch ||
      pr.isCrossRepository !== false ||
      !pr.headRefOid
    )
      throw Error("Another pull request");
    return {
      ...{ number, url, state: "OPEN", head: pr.headRefOid, draft: pr.draft },
      conflicts: pr.conflicts,
      base: pr.baseRefOid,
      intoDefault: pr.intoDefault,
    };
  }

  async function readFacts(run: Run, catalog: Catalog): Promise<Facts> {
    const { next, result, settled = 0 } = run;
    const none: Turn = { kind: "none" };
    const facts: Facts = {
      now: Date.now(),
      turns: {
        ...{ code: none, open: none, review: none, fix: none },
        conflicts: none,
      },
    };
    const { turns } = facts;
    const access = accessTo(projects, catalog, run.projectId);
    if (access.kind !== "ready") return { ...facts, project: access };
    const { project } = access;
    const of = (step?: { requestId: string }) =>
      step && projects.assignment(step.requestId);
    const review = of(next.review);
    const turn = (step: StepId, record?: Assignment) =>
      turnOf(record, catalog, run.done?.includes(step));
    [turns.code, turns.open, turns.review, turns.fix] = await Promise.all([
      turn("code", projects.assignment(run.id)),
      turn("open", openingOf(run, projects)),
      turn("review", review),
      turn("fix", of(next.fix)),
    ]);
    const fixes = fixesOf(run);
    facts.fixes = fixes.map((f) => ({
      head: f.revision,
      base: f.baseRevision,
    }));
    if (fixes.length > settled)
      turns.conflicts = await turnOf(fixes.at(-1), catalog);
    if (turns.code.kind === "none")
      turns.code = { kind: "lost", reason: "Its agent was never started." };
    const { repository } = project;
    const ended = ({ kind }: Turn) => kind === "done" || kind === "unsure";
    const writer = turns.open.kind === "none" ? turns.code : turns.open;
    if (
      run.pull ||
      ended(writer) ||
      (writer.kind === "lost" && (writer.gone || writer.hidden || run.resumed))
    )
      facts.pull = await readPull(run, repository).catch(
        () => "unread" as const,
      );
    const { pull } = facts;
    facts.reviewed = review?.revision;
    if (
      next.conflicts &&
      pull &&
      pull !== "unread" &&
      (pull.conflicts || (run.resumed && pull.conflicts === undefined))
    )
      facts.byHand = byHand(pull, catalog);
    if (run.resumed && !result && pull && pull !== "unread")
      await addOwnSteps(
        facts,
        pull,
        review,
        of(next.fix),
        run.resumed,
        catalog,
      );
    if (
      !result &&
      pull &&
      pull !== "unread" &&
      pull.state === "OPEN" &&
      ended(turns.fix.kind === "none" ? turns.review : turns.fix)
    )
      facts.findings = await services
        // Never cached, because the next step starts on this answer.
        .readFindings(repository, pull.number, "", "fresh")
        .then(
          (found) => ({
            head: found.head,
            open: openThreads(found).map((t) => t.id),
            unresolved: unresolved(found),
            answered: openThreads(found).some((t) => t.answered),
            inText: !!found.inText?.includes(review?.revision ?? ""),
          }),
          () => "unread" as const,
        );
    return facts;
  }

  const catalogAndAgents = async () => {
    const catalog = await directory();
    return { catalog, ...(await linkedAgents(catalog)) };
  };

  // The launch or the message of a step is the only proof that it started.
  const isStarted = (step: "open" | TriggerId, requestId: string) =>
    step === "open"
      ? projects.publication(requestId)
      : projects.assignment(requestId);

  // The approved launch of a step. A fix of conflicts takes its next ID.
  function approvedFor(run: Run, step: TriggerId): ApprovedLaunch {
    const { conflicts } = run.next;
    if (step !== "conflicts") return run.next[step]!;
    const { requestIds, ...others } = conflicts!;
    return { ...others, requestId: requestIds[fixesOf(run).length] };
  }

  // Unlike the other steps, a fix of conflicts obeys the switch of the project. It can
  // come long after the task was started.
  const isOn = (sourceId: string) => workflowOf(workflows.list(), sourceId).on;

  async function start(
    run: Run,
    decision: Extract<Decision, { kind: "start" }>,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const { step } = decision;
    // For conflicts, only the switch of the project asks for the owner.
    const hold = (note: string) =>
      step === "conflicts" ? wait(step, note) : still(run, step, note);
    const code = projects.assignment(run.id)!;
    const approved = step === "open" ? undefined : approvedFor(run, step);
    const message = !approved?.bot;
    const { requestId } = approved ?? run.next.open!;
    const { orchestrator } = approved ?? code;
    const tool = orchestratorNames[orchestrator];
    if (message ? catalog.errors.length : silent(catalog, orchestrator))
      return hold(
        message ? uncheckedTools(catalog) : `Ducky cannot check ${tool}.`,
      );
    const access = accessTo(projects, catalog, run.projectId, orchestrator);
    if (access.kind === "gone") return stop(step, access.reason);
    if (access.kind !== "ready")
      return withoutProject(run, step, access.kind, access.reason);
    // It can be archived since it ended.
    if (message && !catalog.agents.some((a) => a.id === code.agentId))
      return stop(step, goneFrom(tool));
    const { sourceId } = access.project;
    const off = () =>
      step === "conflicts" && !isOn(sourceId)
        ? "The workflow of this project is off. Turn it on, or choose Fix conflicts."
        : undefined;
    const reason = off();
    if (reason) return wait(step, reason, true);
    const held = slots.held(catalog, requestId);
    if (held) return hold(held);
    if (!message) {
      // Restoring an older database brings back a workflow, but not its launches.
      const before =
        catalog.agents.some((a) => a.launchId === requestId) ||
        (await hasBranch(sourceId, launchBranch(requestId)).catch(() => null));
      if (before === null) return hold("Ducky cannot check Git.");
      if (before)
        return stop(step, `This step was already started. Check ${tool}.`);
    }
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return hold("Ducky is restarting for an update.");
    let late: string | undefined;
    const gate = () => {
      late =
        slots.held(catalog, requestId) ??
        (Date.now() - checkedAt > fresh
          ? "The start took too long, so Ducky checks again."
          : undefined) ??
        off();
      const now = workflows.run(run.id);
      return (
        late ??
        (now && !now.dismissed && now.state.kind !== "stopped"
          ? undefined
          : "This workflow was stopped.")
      );
    };
    const send = () => {
      const agentId = code.agentId!;
      return publish(
        services,
        projects,
        catalogAndAgents,
        {
          ...{ requestId, agentId, draft: false },
          updatedAt: catalog.agents.find((a) => a.id === agentId)?.updatedAt,
          prompt: run.next.open!.prompt,
        },
        {
          ...{ projectId: run.projectId, tool: orchestrator },
          ...{ branch: launchBranch(run.id), gate },
        },
      );
    };
    const begin = () => {
      if (decision.step === "open") return send();
      const { findings, pull } = decision;
      const known = { prNumber: pull.number, revision: pull.head! };
      const request: ApprovedLaunch = {
        ...approved!,
        ...known,
        existingAgentId: message ? code.agentId : undefined,
        prompt: fillBlanks(approved!.prompt, { ...known, findings }),
      };
      const how: Planning = {
        ...{ planned: true, approvedBot: true, gate },
        ...{
          workflow: run.id,
          branch: launchBranch(run.id),
          sending: findings,
          baseRevision: step === "conflicts" ? pull.base : undefined,
        },
      };
      const go = () =>
        launch(
          services,
          projects,
          bots,
          workflows,
          catalog,
          directory,
          projectSnapshot,
          request,
          how,
        );
      // Two new worktrees at once can fail on the lock of the Git config.
      return message ? go() : alone("start " + sourceId, go);
    };
    try {
      const { status, body } = await begin();
      if (isStarted(step, requestId)) return wait(step);
      if (late) return hold(late);
      const error = "error" in body ? body.error : "The start was refused.";
      // Everything is on GitHub, so the pull request may be opening by hand.
      if (status === 409 && error === nothingToSend)
        return wait(
          step,
          "The agent has no work to send. Read its answer, or open the pull request.",
          true,
        );
      // It is missing once an origin was added again.
      if (error === noDefaultBranch) return wait(step, error, true);
      return status === 502 ? hold(error) : stop(step, error);
    } catch (error) {
      if (isStarted(step, requestId)) return wait(step);
      return error instanceof Refusal && error.status !== 502
        ? stop(step, error.message)
        : hold("Ducky could not check everything it needs.");
    } finally {
      release();
    }
  }

  async function advance(run: Run, catalog: Catalog) {
    const checkedAt = Date.now();
    const facts = await readFacts(run, catalog);
    const { decision, result } = decide(run, facts);
    if (decision.kind === "same") return;
    const pull =
      facts.pull && facts.pull !== "unread"
        ? { number: facts.pull.number, url: facts.pull.url }
        : run.pull;
    // With its pull request open, how the agent that wrote it ended says nothing more.
    const isOver = (id: StepId) => {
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
        // It can happen again, so each one ends by itself.
        id !== "conflicts" && (run.done?.includes(id) || isOver(id)),
    );
    // Every fix until now is over when the decision is about something else.
    const settled =
      decision.kind === "start" ||
      !("step" in decision && decision.step === "conflicts")
        ? facts.fixes?.length
        : undefined;
    const change = (next: Next, dismissed?: true) =>
      workflows.change(run.id, {
        state: withTime(next),
        ...(pull && { pull }),
        ...(done.length && { done }),
        ...(settled && { settled }),
        ...{ result, dismissed, seen: undefined },
      });
    switch (decision.kind) {
      case "over":
        return change(stop(decision.step, decision.reason), true);
      case "start":
        // A crash during the start must not lose what the steps ended with.
        if (decision.step === "conflicts") change(wait("conflicts"));
        return change(await start(run, decision, catalog, checkedAt));
      default:
        return change(decision);
    }
  }

  // A pull request that ended needs nobody, and neither does its workflow.
  async function retire({ id, pull, projectId, state }: Run) {
    const project = projects.list().find((p) => p.id === projectId);
    if (!project) return;
    // The owner can have opened it since the workflow stopped.
    const item = pull?.number ?? launchBranch(id);
    const found = await services
      .readOutcomes(project.repository, [item])
      .get(item)!;
    if (!found.length) return;
    const is = (state: Pull["state"]) => found.some((p) => p.state === state);
    if (is("OPEN")) workflows.markClosed(id, false);
    else if (is("MERGED") || state.kind === "ready") workflows.dismiss(id);
    else workflows.markClosed(id, true);
  }

  // The ready workflows whose pull request has conflicts in the answer that the pages
  // share, so that the others ask GitHub for nothing.
  async function conflicted(runs: Run[]) {
    const watched = runs.filter(
      ({ next, state }) => state.kind === "ready" && next.conflicts,
    );
    if (!watched.length) return new Set<string>();
    const data = await overview();
    const stuck = data.prs.filter(
      (pr) => pr.conflicts && !pr.conflictsUnsure && handlesConflicts(pr, data),
    );
    const urls = new Set(stuck.map((pr) => pr.url.toLowerCase()));
    return new Set(
      watched
        .filter(
          (run) =>
            urls.has(run.pull?.url.toLowerCase() ?? "") ||
            // A crash can come between a start and what the run says about it.
            fixesOf(run).length > (run.settled ?? 0),
        )
        .map(({ id }) => id),
    );
  }

  function save({ workflow }: Extract<WorkflowRequest, { type: "save" }>) {
    if (!projects.enabled().has(workflow.sourceId))
      return refuse(403, notInDucky);
    for (const { id } of triggers) {
      const worker = workflow[id];
      if (!worker || worker === author) continue;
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

  return {
    async tick() {
      const list = workflows.runs().filter((run) => !run.dismissed);
      if (!list.length) return;
      // Also confirms the launches whose agent a tool lists late.
      const { catalog } = await catalogAndAgents();
      // Without this answer, the tasks stay ready. The page says what failed.
      const stuck = await conflicted(list).catch(() => new Set<string>());
      await Promise.all(
        list.map(({ id }) =>
          alone("workflow " + id, async () => {
            const run = workflows.run(id);
            if (!run || run.dismissed) return;
            await (run.state.kind === "waiting" || stuck.has(id)
              ? advance(run, catalog)
              : retire(run).catch(() => {}));
          }),
        ),
      );
    },
    handle(request: WorkflowRequest) {
      if (request.type === "save") return save(request);
      const { id, type } = request;
      const run = workflows.run(id);
      if (!run) return refuse(404, "This workflow is no longer available.");
      if (type === "resume") return resume(run, request.at);
      if (run.dismissed) return ok();
      const shown = showRun(run);
      if (type === "stop" ? !canStop(shown) : run.state.kind === "waiting")
        return refuse(409, "This workflow changed. Check it again.");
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
