import { chiefOfSteps } from "./talks.ts";
import {
  askingBlock,
  blockLaunches,
  longestShown,
  tailOf,
  withUnsent,
} from "./blocked.ts";
import { checkLaunches, checkState, lastCheck } from "./final.ts";
import { fixOf } from "./improvements.ts";
import { type Findings } from "./findings.ts";
import { type Block } from "./schema/blocks.ts";
import { countFindings, countSent } from "./local.ts";
import { leftOut, openChoice } from "./reviewer-choice.ts";
import { type Agent } from "./schema/agents.ts";
import { type Assignment, type NextSteps } from "./schema/launch.ts";
import {
  type FindingCounts,
  type LocalWork,
  type ShownLocal,
} from "./schema/local.ts";
import { type ProofCounts } from "./schema/proofs.ts";
import { type ShownReport } from "./schema/reports.ts";
import { type Stack } from "./schema/early.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import {
  author,
  type ReviewState,
  type Run,
  type ShownRun,
  type StepId,
} from "./schema/workflows.ts";
import { stepState } from "./workflows-words.ts";

// The steps once the owner decided about the design. A reviewer that needs one leaves
// without it, and then there can be nothing to fix.
export function settledSteps(
  { review, fix, ...steps }: NextSteps,
  designed: boolean,
): NextSteps {
  const left = review?.flatMap(({ withDesign, ...step }) =>
    withDesign && !designed ? [] : [step],
  );
  return {
    ...steps,
    review: left?.length ? left : undefined,
    fix:
      left?.length === review?.length ||
      left?.some((step) => step.comments || steps.local)
        ? fix
        : undefined,
  };
}

// The reviewers that a run still has to start or to wait for: none that its rule skips,
// and once the others ended, only those that the owner started since.
export const reviewersOfRun = ({ late, next, skipped }: Run) =>
  (next.review ?? []).filter(({ requestId }) =>
    late ? late.includes(requestId) : !skipped?.reasons[requestId],
  );

function reviewOf(
  { done, reviews, skipped }: Pick<Run, "done" | "reviews" | "skipped">,
  requestId: string,
  started: boolean,
): { review: ReviewState; endedAt?: string; reason?: string } {
  const reason = skipped?.reasons[requestId];
  if (reason) return { review: "skipped", reason };
  const ended = reviews?.[requestId];
  if (ended) return { review: ended.end, endedAt: ended.at };
  // Older runs had only one reviewer.
  if (done?.includes("review")) return { review: "done" };
  return { review: started ? "working" : "waiting" };
}

const showLocal = (
  state: Run["state"],
  { anyway, commit, done, end, sends = [] }: LocalWork = {},
  counts = countFindings([]),
  stays?: true,
  sent = countSent(undefined, []),
): ShownLocal => ({
  ...{ ...counts, ...sent },
  ...{ commit, stays, end, done },
  sends: sends.map((s) => s.requestId),
  ...(anyway && { anyway: true as const }),
  ...(state.kind === "waiting" &&
    state.step === "fix" &&
    state.you &&
    counts.open > 0 && { unanswered: true as const }),
});

// The pages read every run and design often, and a whole answer can be long.
export const shownBlocks = (
  blocks: Block[],
  started: (requestId: string) => boolean,
) =>
  withUnsent(blocks, started).map((b) => ({
    ...b,
    said: tailOf(b.said, longestShown),
  }));

const showStack = ({
  approvalLost,
  behind,
  link,
  mergedAt,
  number,
  url,
}: Stack): ShownRun["stack"] => ({
  ...{ number, url, behind, unlinked: link?.failed },
  ...(mergedAt && { merged: true as const }),
  ...(approvalLost && { approvalLost: true as const }),
});

// The approved steps that can have a bot.
export function agentSteps({
  conflicts,
  final,
  fix,
  review = [],
  update,
}: NextSteps) {
  return [
    ...[...review, fix, update?.fixer, conflicts],
    ...[final?.check, final?.findings, final?.ci],
  ].flatMap((step) => step ?? []);
}

// Their bots, each one once.
export const botsOfSteps = (next: NextSteps): string[] => [
  ...new Set(agentSteps(next).flatMap(({ bot }) => bot?.id ?? [])),
];

export function showRun(
  {
    next,
    done,
    reviews,
    skipped,
    late,
    settled: _,
    resumed: __,
    seenHead: ___,
    rules: ____,
    restored: _____,
    talks: ______,
    again: _______,
    chooses: ________,
    kept,
    choices,
    blocks,
    early,
    local,
    ...run
  }: Run,
  // Whether this launch was started.
  started: (requestId: string) => boolean = () => false,
  // Only for a review in Ducky.
  counts?: FindingCounts,
  // What its bots say that they checked.
  reports: ShownReport[] = [],
  // How many success criteria are proven.
  proof?: ProofCounts,
  // Only for a review in Ducky that got a message about its findings.
  sent?: ReturnType<typeof countSent>,
): ShownRun {
  const { open, review, fix, final, conflicts } = next;
  const bots = botsOfSteps(next);
  const left = leftOut({ choices, kept, skipped });
  const failed = choices?.at(-1)?.failed;
  const opening = {
    ...{ id: "open" as const, by: open ? author : ("you" as const) },
    requestId: open?.requestId,
  };
  return {
    ...run,
    ...(next.local && {
      local: showLocal(run.state, local, counts, next.local.stays, sent),
    }),
    ...(early && {
      updates: {
        ids: (early.sends ?? []).map((s) => s.requestId),
        ...(early.end && { done: true as const }),
      },
    }),
    ...(early?.stack && { stack: showStack(early.stack) }),
    ...((failed || openChoice({ choices, kept })) && { choosing: { failed } }),
    ...(blocks && { blocks: shownBlocks(blocks, started) }),
    chief: chiefOfSteps(next),
    ...(final?.byYou && { byYou: true as const }),
    ...(reports.length && { reports }),
    ...(proof && { proof }),
    ...(bots.length && { bots }),
    conflicts: conflicts && {
      by: conflicts.bot?.id ?? author,
      requestIds: conflicts.requestIds.filter(started),
    },
    steps: [
      { id: "code", by: run.botId, requestId: run.id },
      ...(next.local
        ? [
            {
              ...{ id: "commit" as const, by: author },
              requestId: next.local.requestId,
            },
          ]
        : [opening]),
      ...(review ?? []).map(({ bot, profile, requestId }) => ({
        id: "review" as const,
        by: bot?.id,
        use: profile,
        requestId,
        ...reviewOf({ done, reviews, skipped }, requestId, started(requestId)),
        ...(left.get(requestId) && {
          ...{ left: "lead" as const, reason: left.get(requestId) },
        }),
      })),
      ...(fix
        ? [
            {
              id: "fix" as const,
              by: fix.bot?.id ?? author,
              use: fix.profile,
              requestId: next.local
                ? local?.sends?.at(-1)?.requestId
                : started(fix.requestId)
                  ? fix.requestId
                  : fixOf({ ...run, next }),
              // In Ducky, a later finding gets another message.
              ...(late &&
                !next.local &&
                started(fix.requestId) && {
                  earlier: done?.includes("fix")
                    ? ("done" as const)
                    : ("now" as const),
                }),
            },
          ]
        : []),
      ...(early
        ? [
            {
              id: "update" as const,
              by:
                early.sends?.at(-1)?.by === "fixer"
                  ? next.update?.fixer?.bot?.id
                  : author,
              requestId: early.sends?.at(-1)?.requestId,
            },
          ]
        : []),
      ...(next.local && !next.local.stays ? [opening] : []),
      ...(final
        ? [
            {
              id: "final" as const,
              by: final.check.bot?.id,
              use: final.check.profile,
              requestId: lastCheck(run)?.requestId,
            },
          ]
        : []),
    ],
  };
}

// The robot comments that nobody resolved, also those where a person wrote.
export const unresolved = ({ threads }: Findings) =>
  threads.filter((t) => !t.resolved).length;

// A ready task can still get conflicts, or a commit that nobody checked. Its workflow
// goes on until its pull request is merged or closed.
export const isWatching = ({
  state,
  dismissed,
  conflicts,
  local,
  steps,
}: Pick<ShownRun, "state" | "dismissed" | "conflicts" | "local" | "steps">) =>
  state.kind === "ready" &&
  !dismissed &&
  // On this Mac, Ducky watches for the merge into the default branch.
  (!!conflicts || !!local?.stays || steps.some((s) => s.id === "final"));

// What the final check of a ready task says: the owner can merge it, or has to decide.
// Undefined without a final check.
export function finalAnswer(run: Pick<ShownRun, "state" | "checks">) {
  const check = lastCheck(run);
  const state = run.state.kind === "ready" && check && checkState(check);
  if (state && (state.kind === "merge" || state.kind === "asks")) return state;
}

// It ended, and the owner did not take it out of what needs them.
export const needsLook = ({ dismissed, seen, state }: ShownRun) =>
  state.kind !== "waiting" && !dismissed && !seen;

export const canStop = (run: ShownRun) =>
  run.state.kind === "waiting" || isWatching(run);

// A run that the owner stopped or dismissed, or that a newer one replaced, is dismissed.
export const canResume = ({
  dismissed,
  state,
}: Pick<ShownRun, "dismissed" | "state">) =>
  state.kind === "stopped" && !dismissed && !state.closed;

// Whether a reviewer that was skipped can still start.
export function canReview(run: Pick<Run, "checks" | "dismissed" | "state">) {
  const last = lastCheck(run);
  return (
    run.state.kind !== "stopped" &&
    !run.dismissed &&
    !(last && ["merging", "merged"].includes(checkState(last).kind))
  );
}

// What to say until the next check, a minute later at most.
export const resumedState = (step: StepId) => ({
  ...{ kind: "waiting" as const, step },
  note: "Ducky continues it in less than a minute.",
});

// Its project is not what the owner linked for some minutes, so nothing continues.
export const lacksProject = ({
  dismissed,
  state,
}: Pick<ShownRun, "dismissed" | "state">) =>
  !dismissed && state.kind === "waiting" && state.project === "missing";

export const isReviewing = ({ review }: ShownRun["steps"][number]) =>
  !!review && review !== "waiting" && review !== "skipped";

// The next step can start, or runs, without the owner.
export const goesOn = (run: Pick<ShownRun, "dismissed" | "state">) =>
  run.state.kind === "waiting" && !run.state.you && !lacksProject(run);

// The step that starts next without the owner, once the current one ended.
export function startsNext(run: ShownRun): StepId | undefined {
  if (!goesOn(run)) return;
  if (run.result)
    return run.state.kind === "waiting" &&
      run.state.step === "conflicts" &&
      run.steps.some((s) => s.id === "final")
      ? "final"
      : undefined;
  const next = run.steps.find(
    (step) => step.review === "waiting" || stepState(run, step.id) === "next",
  );
  return next && next.by !== "you" ? next.id : undefined;
}

// Made once for each array, because every agent is compared with every workflow. So
// nobody may add to an array after it was given here.
type Launched = Map<string, { agent: string; place: number }>;
const launched = new WeakMap<Assignment[], Launched>();
const worked = new WeakMap<
  ShownRun[],
  { assignments: Assignment[]; runs: Map<string, ShownRun[]> }
>();
const none: Assignment[] = [];

function agentOfLaunch(assignments: Assignment[]) {
  let index = launched.get(assignments);
  if (index) return index;
  index = new Map();
  for (const [place, a] of assignments.entries()) {
    const agent = a.agentId ?? a.existingAgentId;
    if (agent) index.set(a.requestId, { agent, place });
  }
  launched.set(assignments, index);
  return index;
}

// The workflows of each agent, in the order of `runs`.
function runsOfAgent(runs: ShownRun[], assignments: Assignment[]) {
  const known = worked.get(runs);
  if (known?.assignments === assignments) return known.runs;
  const index = new Map<string, ShownRun[]>();
  for (const run of runs)
    for (const agent of agentsOf(run, assignments)) {
      const own = index.get(agent);
      if (own) own.push(run);
      else index.set(agent, [run]);
    }
  worked.set(runs, { assignments, runs: index });
  return index;
}

// The agents that did a step of a workflow, in the order of their launches.
export function agentsOf(
  {
    steps,
    conflicts,
    checks,
    blocks,
    improved,
    local,
    updates,
  }: Pick<ShownRun, "steps"> &
    Pick<
      Partial<ShownRun>,
      "conflicts" | "checks" | "blocks" | "improved" | "local" | "updates"
    >,
  assignments: Assignment[] = none,
) {
  const ids = [
    ...steps.map((s) => s.requestId),
    ...(conflicts?.requestIds ?? []),
    ...(local?.sends ?? []),
    ...(updates?.ids ?? []),
    ...(improved ?? []).map((i) => i.requestId),
    ...checkLaunches({ checks }),
    ...blockLaunches({ blocks }),
  ];
  const index = agentOfLaunch(assignments);
  return new Set(
    ids
      .flatMap((id) => (id && index.get(id)) || [])
      .sort((a, b) => a.place - b.place)
      .map((found) => found.agent),
  );
}

// What a workflow that is at its reviews says about one of its agents. It asks for the
// owner once, whatever the number of its reviewers.
function duringReviews(
  run: ShownRun,
  agent: Pick<Agent, "id" | "updatedAt">,
  assignments?: Assignment[],
): "next" | "ready" | undefined {
  const { dismissed, state, steps } = run;
  if (state.kind === "ready" || state.step !== "review") return;
  const isOf = (step: ShownRun["steps"][number]) =>
    agentsOf({ steps: [step] }, assignments).has(agent.id);
  if (state.kind === "waiting") {
    // Only the first reviewer whose end is not known needs the owner.
    const asking = steps.find((s) => s.review === "unsure");
    return asking && !isOf(asking) ? "next" : undefined;
  }
  const mine = steps.find((s) => s.review && isOf(s));
  if (!mine) return;
  // It goes on after the stop, which the owner knows. Its later work is other work.
  if (mine.review === "working") return dismissed ? undefined : "next";
  return mine.endedAt && Date.parse(agent.updatedAt) <= Date.parse(mine.endedAt)
    ? "ready"
    : undefined;
}

// The workflow that the owner ended while this agent and others reviewed for it, and
// whether another one still works. Their ends are one notification.
export function reviewedTogether(
  { id }: Pick<Agent, "id">,
  { agents, assignments, workflows }: Snapshot,
): { run: string; goesOn: boolean } | undefined {
  for (const { dismissed, id: run, state, steps } of workflows?.runs ?? []) {
    if (!dismissed || state.kind !== "stopped" || state.step !== "review")
      continue;
    const reviewers = steps
      .filter(isReviewing)
      .map((step) => ({ step, ids: agentsOf({ steps: [step] }, assignments) }));
    if (!reviewers.some(({ ids }) => ids.has(id))) continue;
    const goesOn = reviewers.some(({ step, ids }) => {
      if (step.review !== "working" || ids.has(id)) return false;
      // The tool can say that it ended before the workflow does.
      const agent = agents.find((a) => ids.has(a.id));
      return !agent || ["running", "waiting"].includes(agent.status);
    });
    return { run, goesOn };
  }
}

// Whether a workflow that stopped speaks for a reviewer that ended after it.
export const endedQuietly = (
  run: ShownRun,
  agent: Pick<Agent, "id" | "status" | "updatedAt">,
  assignments?: Assignment[],
) =>
  run.state.kind === "stopped" &&
  // A question still needs an answer.
  agent.status !== "waiting" &&
  !!duringReviews(run, agent, assignments);

// Whether a task that is reviewed in Ducky waits for the owner. It says so once, in the
// place of its agents.
export const waitsHere = (run: ShownRun) =>
  !!run.local &&
  !run.result &&
  !run.dismissed &&
  run.state.kind === "waiting" &&
  !!run.state.you &&
  !askingBlock(run);

// What a workflow changes about an agent that ended: the next step takes over, or the
// workflow ended too and speaks for it. What the agent does later is other work.
export function followedAs(
  agent: Pick<Agent, "id" | "updatedAt">,
  runs: ShownRun[] = [],
  assignments: Assignment[] = none,
): "next" | "ready" | undefined {
  const mine = runsOfAgent(runs, assignments).get(agent.id) ?? [];
  // The question is about the agent that is blocked, and about who looked at it.
  if (mine.some((r) => askingBlock(r) || waitsHere(r))) return "ready";
  // The notification about the project speaks for the agent too.
  if (mine.some(({ state }) => state.kind === "waiting" && !state.you))
    return "next";
  const said = mine.flatMap((r) => duringReviews(r, agent, assignments) ?? []);
  if (said.length) return said[0];
  // Its agents ended long ago. Only its conflicts wait for the owner.
  if (mine.some(({ result, state }) => result && state.kind === "waiting"))
    return "ready";
  if (
    mine.some(
      ({ state }) =>
        state.kind !== "waiting" &&
        !!state.at &&
        Date.parse(agent.updatedAt) <= Date.parse(state.at),
    )
  )
    return "ready";
}
