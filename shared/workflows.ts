import { folderRepository } from "../services/none/index.ts";
import { hasCode } from "./tasks.ts";
import { pullAt } from "./links.ts";
import { reviewsArchitecture } from "./architecture.ts";
import {
  answererOf,
  askingBlock,
  blockLaunches,
  chiefOf,
  isLooked,
  longestShown,
  restarting,
  tailOf,
  withUnsent,
} from "./blocked.ts";
import { botsOf } from "./bots.ts";
import {
  askOf,
  checkLaunches,
  checkState,
  lastCheck,
  mergingOf,
} from "./final.ts";
import { designJob, formatOf } from "./designs.ts";
import { type Findings } from "./findings.ts";
import {
  isLaunchBranch,
  launchBranch,
  launchPrompt,
  taskWriters,
  worktreeBlank,
} from "./launch.ts";
import { lookingNote, type Block, type BlockedStep } from "./schema/blocks.ts";
import { commitPrompt, countFindings, localBlanks } from "./local.ts";
import { publishPrompt } from "./publish.ts";
import { type Agent } from "./schema/agents.ts";
import { type Bot } from "./schema/bots.ts";
import {
  aKind,
  hasUse,
  kindOf,
  kindsWith,
  type KindId,
} from "./schema/kinds.ts";
import { type Commenter } from "./schema/comments.ts";
import { reviewersName } from "./limits.ts";
import {
  conflictLimit,
  mostReviewers,
  type ApprovedLaunch,
  type Assignment,
  type LaunchRequest,
  type NextSteps,
} from "./schema/launch.ts";
import {
  type FindingCounts,
  type LocalWork,
  type ShownLocal,
} from "./schema/local.ts";
import { type Approving, type Check } from "./schema/checks.ts";
import {
  canPost,
  profileOf,
  profiles,
  type ProfileId,
} from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type ShownReport } from "./schema/reports.ts";
import { type Task } from "./schema/tasks.ts";
import { orchestratorNames, type OrchestratorId } from "./schema/tools.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import {
  author,
  type ReviewState,
  type Run,
  type ShownRun,
  type StepId,
  type TriggerId,
  type Worker,
  type Workflow,
} from "./schema/workflows.ts";

export type Trigger = {
  id: TriggerId;
  title: string;
  // The same in a project that reviews in Ducky.
  localTitle?: string;
  // What it asks for. A bot fits if its kind has one of them.
  uses: ProfileId[];
  // The agent that wrote the code can do it too.
  author: boolean;
  // It takes several bots, as many as the limits of the project say.
  several?: true;
};

// What starts a bot, in the order of the work. Conflicts can come at any time. A new
// trigger is a new line.
export const triggers: Trigger[] = [
  {
    // Before the code. The approval of its design starts the bot that writes it.
    id: "design",
    title: "A task starts",
    uses: [designJob],
    author: false,
  },
  {
    id: "review",
    title: "A pull request opens",
    localTitle: "The work is committed",
    // The next trigger needs its comments.
    uses: profiles.map((p) => p.id).filter(canPost),
    author: false,
    several: true,
  },
  {
    id: "fix",
    title: "A review has findings",
    uses: ["review-fixer"],
    author: true,
  },
  {
    // It reads the finished work, and changes nothing.
    id: "final",
    title: "Everything else ended",
    uses: ["final-checker"],
    author: false,
  },
  {
    id: "conflicts",
    title: "A pull request has conflicts",
    uses: ["conflict-fixer"],
    author: true,
  },
];

export const stepNames: Record<StepId, string> = {
  code: "Write the code",
  commit: "Commit the work",
  open: "Open the pull request",
  review: "Review it",
  fix: "Fix the findings",
  final: "Final check",
  conflicts: "Fix the conflicts",
};

// Where an agent stopped, also before the workflow.
export const blockedNames: Record<BlockedStep, string> = {
  ...stepNames,
  design: "Write the design",
};

// What a restore says about the steps that it holds back.
export const restoredReason = (steps: StepId[]) =>
  `Ducky was restored from a copy, and cannot tell if it already asked for this. It did not continue: ${steps.map((id) => `“${stepNames[id]}”`).join(", ")}.`;

export const authorName = "The bot that wrote the code";

export const runItem = (id: string) => "Workflow:" + id;

// What a project has before the owner changes it.
export const firstWorkflow = (sourceId: string): Workflow => ({
  sourceId,
  on: false,
  openPR: false,
  fix: author,
});

export const workflowOf = (workflows: Workflow[] = [], sourceId: string) =>
  workflows.find((w) => w.sourceId === sourceId) ?? firstWorkflow(sourceId);

const triggerOf = (id: TriggerId) => triggers.find((t) => t.id === id)!;

// What the owner reads about a trigger, also in a project that reviews in Ducky.
export const titleOf = ({ localTitle, title }: Trigger, inDucky: boolean) =>
  (inDucky && localTitle) || title;

export const titleAt = (id: TriggerId, inDucky: boolean) =>
  titleOf(triggerOf(id), inDucky);

// Without a code service, nothing has conflicts on a pull request.
export const triggersFor = (stays: boolean) =>
  triggers.filter((t) => !stays || t.id !== "conflicts");

// What a trigger asks of a bot of this kind. Undefined when it does not fit.
export const useAt = (id: TriggerId, kind: KindId) =>
  triggerOf(id).uses.find((use) => hasUse(kind, use));

// Whether a reviewer of this kind compares the change with its design.
export const comparesDesign = (kind: KindId) =>
  reviewsArchitecture(useAt("review", kind));

// Why a trigger refuses a bot.
export function misfit(
  id: TriggerId,
  bot: Pick<Bot, "name" | "kind">,
  inDucky = false,
) {
  const { uses } = triggerOf(id);
  if (useAt(id, bot.kind)) return;
  const needs = `“${titleAt(id, inDucky)}” needs ${kindsWith(uses)}.`;
  return bot.name === kindOf(bot.kind).name
    ? needs
    : `${needs} ${bot.name} is ${aKind(bot.kind)}.`;
}

// Whom a trigger names, in the order of the owner.
export const workersAt = (id: TriggerId, workflow: Workflow): Worker[] =>
  [workflow[id] ?? []].flat();

// The bots of a trigger. One that was deleted or got another kind starts nothing.
export const botsAt = (id: TriggerId, workflow: Workflow, bots: Bot[] = []) =>
  workersAt(id, workflow).flatMap(
    (worker) =>
      bots.find(
        (b) =>
          b.id === worker &&
          !b.deleted &&
          b.sourceId === workflow.sourceId &&
          !misfit(id, b),
      ) ?? [],
  );

// The bot that gets a failed CI back from the final check.
export const healerOf = ({ ci, sourceId }: Workflow, bots: Bot[] = []) =>
  botsOf(bots, sourceId).find((b) => b.id === ci && hasUse(b.kind, "ci-fixer"));

// The Architect that the tasks of a project start with. Undefined when they start with the
// code.
export const designerAt = (workflow: Workflow, bots?: Bot[]) =>
  workflow.on ? botsAt("design", workflow, bots).at(0) : undefined;

// Who approves the designs of a checkout now. `chosen` is what the owner chose, if anything.
export function approverOf(
  sourceId: string,
  { bots, workflows }: Pick<Snapshot, "bots" | "workflows">,
): { by: Approving["by"]; chosen?: Approving["by"]; why: string } {
  const { final, on } = workflowOf(workflows?.saved, sourceId);
  const chosen = workflows?.approving?.find((a) => a.sourceId === sourceId)?.by;
  const chief = chiefOf(bots, sourceId, final);
  const you = (why: string) => ({ by: "you" as const, chosen, why });
  if (chosen === "you") return you("You approve each design.");
  if (!chief)
    return you(
      "You approve each design, because this project has no Chief of Staff.",
    );
  if (!on)
    return you(
      "You approve each design, because the workflow of this project is off.",
    );
  return { by: "lead", chosen, why: `${chief.name} approves each design.` };
}

type User = { name: string; orchestrator: OrchestratorId };

// Why two bots cannot share the worktree of a design.
export const twoTools = (first: User, second: User) =>
  first.orchestrator === second.orchestrator
    ? undefined
    : `${first.name} uses ${orchestratorNames[first.orchestrator]} and ${second.name} uses ${orchestratorNames[second.orchestrator]}. They work in the same worktree, so both need the same tool.`;

// The first bot of the project that writes code and cannot build what its Architect
// designs, and why.
export function apartFrom(
  { design, sourceId }: Pick<Workflow, "design" | "sourceId">,
  bots: Bot[] = [],
) {
  const own = botsOf(bots, sourceId);
  const designer = own.find((b) => b.id === design);
  if (!designer) return;
  const userOf = ({ name, settings }: Bot) => ({
    ...{ name, orchestrator: settings.orchestrator },
  });
  for (const bot of own) {
    if (!taskWriters.some((p) => hasUse(bot.kind, p.id))) continue;
    const reason = twoTools(userOf(designer), userOf(bot));
    if (reason) return reason;
  }
}

// What the designer of a task gets. The builder works on the same task after it.
export const designRequest = (
  { includeRelated, projectId, taskId }: LaunchRequest,
  {
    format,
    id,
    instructions: own,
    settings,
  }: Pick<Bot, "format" | "id" | "instructions"> & {
    settings: Pick<
      LaunchRequest,
      "orchestrator" | "provider" | "model" | "reasoning" | "account"
    >;
  },
  instructions: string,
  requestId: string,
): LaunchRequest => ({
  ...{ requestId, projectId, taskId, includeRelated, instructions },
  ...{ ...settings, profile: designJob },
  bot: { id, instructions: own },
  design: { kind: "write", format: formatOf({ format }) },
});

// Why a trigger that takes several bots refuses one more.
export function noPlace(
  id: TriggerId,
  bot: Bot,
  chosen: Bot[],
  most: number,
  inDucky = false,
) {
  const title = titleAt(id, inDucky);
  if (chosen.some((b) => b.id === bot.id))
    return `${bot.name} is already in “${title}”.`;
  if (chosen.length >= most) {
    const higher = most < mostReviewers ? ", or choose a higher number" : "";
    return `“${title}” is full, because “${reviewersName}” is ${most}. Remove a bot first${higher}.`;
  }
}

// Why a number of reviewers is too low for the bots that review now.
export function removeFirst(bots: number, most: number, inDucky = false) {
  const title = titleOf(
    triggers.find((t) => t.several)!,
    inDucky,
  );
  return `“${title}” has ${bots} bots. Remove ${bots - most} first.`;
}

// Whether a launch can have next steps: a new agent that writes code from a task, that
// repairs the default branch, or that writes the rules that the owner accepted.
export const canFollow = ({
  profile,
  taskId,
  repair,
  lessons,
  prNumber,
  existingAgentId,
}: Pick<
  LaunchRequest,
  "profile" | "taskId" | "repair" | "lessons" | "prNumber" | "existingAgentId"
>) =>
  !!(taskId || repair || lessons) &&
  !prNumber &&
  !existingAgentId &&
  taskWriters.some((p) => p.id === profile);

// Whether the agent that writes the code also opens its pull request, because the owner
// allowed it before the start.
export const opensItself = ({
  lessons,
  repair,
}: Pick<Run, "lessons" | "repair">) => !!(lessons || repair);

// Why a workflow is over. The page also reads it.
export const pullMerged = "The pull request was merged.";

// These stand for what is not known yet, and no real one looks like them.
const unknown = {
  prNumber: 900_000_000_001,
  revision: "0".repeat(40),
  finding: 900_000_000_002,
};

// What Ducky fills in the prompts of the steps, and nothing else.
export const blanks = {
  prNumber: "<number of the pull request>",
  revision: "<commit of the pull request>",
  findings: "<IDs of the comments>",
};

const withBlanks = (prompt: string) =>
  prompt
    .replaceAll(String(unknown.prNumber), blanks.prNumber)
    .replaceAll(unknown.revision, blanks.revision)
    .replaceAll(String(unknown.finding), blanks.findings);

// The approved prompt with what is known now. The launch rebuilds the prompt and
// refuses one that differs, so nothing else can have changed.
export const fillBlanks = (
  prompt: string,
  {
    prNumber,
    revision,
    findings = [],
  }: { prNumber: number; revision: string; findings?: number[] },
) =>
  prompt
    .replaceAll(blanks.prNumber, String(prNumber))
    .replaceAll(blanks.revision, revision)
    .replaceAll(blanks.findings, findings.join(", "));

// The approved prompt of a step with the branch that the tool gave to the launch, which
// can have a number.
export const fillBranch = (prompt: string, runId: string, branch: string) =>
  prompt.replaceAll(launchBranch(runId), branch);

// Whether an approved step can work in the worktree of the pull request. The prompts that
// were approved before that was possible speak only of a new one.
export const canShare = ({
  profile,
  prompt,
}: Pick<ApprovedLaunch, "profile" | "prompt">) =>
  profileOf(profile).shares && prompt.includes(worktreeBlank);

const severalTimes = (
  { requestId: _, ...step }: ApprovedLaunch,
  requestIds: string[],
) => ({ ...step, requestIds });

// Its ID is chosen at each start.
const anyTime = ({ requestId: _, ...step }: ApprovedLaunch) => step;

// The prompt of a step that comes later. The one of a message can differ from the one of a
// new agent.
function promptWithBlanks(
  step: LaunchRequest,
  {
    base,
    branch,
    existingAgentId,
    fix = "",
    inDucky,
    project,
    tasks = [],
  }: {
    project: DuckyProject;
    // The task, when only Ducky has its text.
    tasks?: Task[];
    branch: string;
    base: string;
    // The branch, when the bots review in Ducky.
    inDucky?: string;
    // The launch of the fix, which gets the findings.
    fix?: string;
    existingAgentId?: string;
  },
) {
  const url = pullAt(project.repository, unknown.prNumber);
  const data = {
    agents: [],
    errors: {},
    findings: [{ url, open: [unknown.finding], requestId: fix }],
    issues: [],
    projects: [project],
    prs: [
      {
        ...{ number: unknown.prNumber, title: "", url, branch },
        ...{ baseRefName: base, headRefOid: unknown.revision },
        review: "unknown" as const,
      },
    ],
    tasks,
  };
  // The review and its fix come before the pull request, and without a code service there
  // is none.
  const alone =
    !!inDucky &&
    (!hasCode(project) ||
      canPost(step.profile) ||
      ["findings-fixer", "review-fixer"].includes(step.profile));
  const filled = {
    ...step,
    existingAgentId,
    prNumber: alone ? undefined : unknown.prNumber,
    revision: unknown.revision,
  };
  const { shares } = profileOf(step.profile);
  const prompt = launchPrompt(filled, data, shares, inDucky);
  return withBlanks(
    alone ? prompt.replaceAll(unknown.revision, localBlanks.commit) : prompt,
  );
}

// The final check of a run as the owner approved it, with the rules of this release. The
// rules can change between the approval and the check.
export function currentCheck(
  { id, next }: Pick<Run, "id" | "next">,
  linked: DuckyProject,
  base = "",
  tasks?: Task[],
) {
  const { prompt: _, ...check } = next.final!.check;
  const branch = launchBranch(id);
  return {
    ...check,
    prompt: promptWithBlanks(
      { ...check, requestId: id },
      {
        ...{ project: asStarted(next, linked), branch, base, tasks },
        inDucky: next.local && branch,
      },
    ),
  };
}

// The project of some work, as it was when the work started. The work ends in the way that it
// started, also after the project got a code service.
export const asStarted = (
  { local }: Pick<NextSteps, "local">,
  project: DuckyProject,
): DuckyProject =>
  local?.stays
    ? { ...project, repository: folderRepository(project.sourceId) }
    : project;

// The workflow that the tasks of a project follow. Without a code service, each one ends on
// this Mac, also when no bot continues it.
export function followedBy(
  project: Pick<DuckyProject, "repository" | "sourceId">,
  workflows?: Workflow[],
): Workflow {
  const own = workflowOf(workflows, project.sourceId);
  return own.on || hasCode(project)
    ? own
    : { ...firstWorkflow(project.sourceId), on: true };
}

// The steps that follow a launch, as the form shows them and the server checks them.
export function stepsAfter(
  request: LaunchRequest,
  {
    workflow,
    bots,
    project,
    base,
    comments,
    local,
    ids,
    tasks,
  }: {
    workflow: Workflow;
    // The task, when only Ducky has its text.
    tasks?: Task[];
    bots?: Bot[];
    project: DuckyProject;
    // The default branch.
    base: string;
    // Who posts the comments of the reviewer.
    comments?: Commenter;
    // Present when the bots of this task review in Ducky, and whether its pull request
    // then says what they found. Without a reviewer, it changes nothing.
    local?: { summary: boolean };
    ids: Record<"open" | "fix", string> & {
      // Of the message that asks for the commit. Only with `local`.
      commit?: string;
      // By the ID of the bot, only for the reviewers that the owner wants for this task.
      review: Record<string, string>;
      conflicts: string[];
      // Whether this task has the final check, and whether the owner merges it anyway.
      final?: { byYou?: boolean };
      // The bots among the reviewers that only an approved design starts.
      withDesign?: string[];
    };
  },
): NextSteps {
  const { repository } = project;
  const branch = launchBranch(request.requestId);
  const reviewers = botsAt("review", workflow, bots).filter(
    (bot) => ids.review[bot.id],
  );
  const stays = !hasCode(project);
  const inDucky = stays || (local && reviewers.length > 0) ? branch : undefined;
  const prompted = (step: LaunchRequest, existingAgentId?: string) => ({
    ...step,
    prompt: promptWithBlanks(step, {
      ...{ project, branch, base, inDucky, existingAgentId, tasks },
      fix: ids.fix,
    }),
  });
  const byBot = (
    requestId: string,
    bot: Bot,
    profile: ProfileId,
    more?: Partial<LaunchRequest>,
  ) =>
    prompted({
      requestId,
      projectId: request.projectId,
      taskId: request.taskId,
      profile,
      ...bot.settings,
      bot: { id: bot.id, instructions: bot.instructions },
      includeRelated: false,
      instructions: "",
      ...more,
    });
  const [fixer] = botsAt("fix", workflow, bots);
  const [solver] = botsAt("conflicts", workflow, bots);
  const [lead] = ids.final ? botsAt("final", workflow, bots) : [];
  const healer = healerOf(workflow, bots);
  // The agent that writes the code. It keeps its own setup.
  const byAuthor = (requestId: string, profile: ProfileId) =>
    prompted(
      {
        requestId,
        orchestrator: request.orchestrator,
        projectId: request.projectId,
        profile,
        provider: request.provider,
        instructions: "",
      },
      "author",
    );
  // Stands for the ID of a step that gets one at each start.
  const finish = (bot: Bot) =>
    anyTime(byBot(request.requestId, bot, "final-fixer"));
  const [first] = ids.conflicts;
  const solving =
    workflow.conflicts === author
      ? byAuthor(first, "conflict-fixer")
      : solver && byBot(first, solver, "conflict-fixer");
  // Without comments on the code service, there is nothing to send. Ducky gets every
  // finding.
  const posts = inDucky
    ? reviewers.length > 0
    : reviewers.some((bot) => bot.comments);
  return {
    ...(inDucky && {
      local: {
        requestId: ids.commit ?? "",
        prompt: commitPrompt(branch, base, stays),
        ...(stays && { stays: true as const }),
      },
    }),
    open:
      workflow.openPR && !stays
        ? {
            requestId: ids.open,
            prompt: publishPrompt(
              {
                ...{ repository, branch, base, files: 0, draft: false },
                taskId: request.taskId,
                reviewed: inDucky
                  ? {
                      summary: local?.summary ? localBlanks.summary : undefined,
                    }
                  : undefined,
              },
              false,
            ),
          }
        : undefined,
    review: reviewers.length
      ? reviewers.map((bot) => ({
          ...byBot(
            ids.review[bot.id],
            bot,
            useAt("review", bot.kind)!,
            !inDucky && bot.comments && comments ? { comments } : {},
          ),
          ...(request.design?.kind === "follow" &&
            comparesDesign(bot.kind) &&
            ids.withDesign?.includes(bot.id) && { withDesign: true as const }),
        }))
      : undefined,
    fix: !posts
      ? undefined
      : workflow.fix === author
        ? byAuthor(ids.fix, "findings-fixer")
        : fixer && byBot(ids.fix, fixer, "review-fixer"),
    final: lead && {
      check: anyTime(
        byBot(request.requestId, lead, "final-checker", {
          lessons: request.lessons,
        }),
      ),
      author: anyTime(byAuthor(request.requestId, "final-fixer")),
      findings: fixer && finish(fixer),
      ci: stays ? undefined : healer && finish(healer),
      // The rules steer every later agent, so only the owner merges them.
      ...((ids.final?.byYou || request.lessons) && { byYou: true as const }),
    },
    conflicts:
      solving && !stays ? severalTimes(solving, ids.conflicts) : undefined,
  };
}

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
): ShownLocal => ({
  ...counts,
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
    blocks,
    local,
    ...run
  }: Run,
  // Whether this launch was started.
  started: (requestId: string) => boolean = () => false,
  // Only for a review in Ducky.
  counts?: FindingCounts,
  // What its bots say that they checked.
  reports: ShownReport[] = [],
): ShownRun {
  const { open, review, fix, final, conflicts } = next;
  const opening = {
    ...{ id: "open" as const, by: open ? author : ("you" as const) },
    requestId: open?.requestId,
  };
  return {
    ...run,
    ...(next.local && {
      local: showLocal(run.state, local, counts, next.local.stays),
    }),
    ...(blocks && { blocks: shownBlocks(blocks, started) }),
    ...(final?.byYou && { byYou: true as const }),
    ...(reports.length && { reports }),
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
      })),
      ...(fix
        ? [
            {
              id: "fix" as const,
              by: fix.bot?.id ?? author,
              use: fix.profile,
              requestId: next.local
                ? local?.sends?.at(-1)?.requestId
                : fix.requestId,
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

type Conflicted = Pick<
  PR,
  "url" | "branch" | "isCrossRepository" | "draft" | "intoDefault"
>;

type Watched = Pick<Snapshot, "workflows" | "projects" | "plans" | "fixes">;

const isBeingFixed = (url: string, fixes: Watched["fixes"]) =>
  !!fixes?.some(
    (f) => f.url.toLowerCase() === url.toLowerCase() && f.state === "fixing",
  );

// The workflow that can fix the conflicts of this pull request.
const solverOf = (pr: Conflicted, { workflows }: Watched) =>
  workflows?.runs.find(
    (r) =>
      !r.dismissed &&
      r.conflicts &&
      // It keeps its pull request only once the author ended. Until then, only its own
      // branch leads to it.
      (r.pull
        ? r.pull.url.toLowerCase() === pr.url.toLowerCase()
        : isLaunchBranch(r.id, pr.branch) && pr.isCrossRepository === false),
  );

// Whether a workflow takes care of the conflicts of this pull request, so they do not
// need the owner. `data` is the overview.
export function handlesConflicts(pr: Conflicted, data: Watched) {
  const run = solverOf(pr, data);
  if (!run || !(goesOn(run) || isWatching(run))) return false;
  const { state } = run;
  if (
    state.kind === "waiting" &&
    state.step === "conflicts" &&
    isBeingFixed(pr.url, data.fixes)
  )
    return true;
  const project = data.projects?.find((p) => p.id === run.projectId);
  return (
    !!project &&
    workflowOf(data.workflows?.saved, project.sourceId).on &&
    !data.plans?.paused &&
    !pr.draft &&
    pr.intoDefault !== false
  );
}

// Whether it also starts another fix. At its limit, it takes the conflicts once more,
// only to stop and ask for the owner.
export const solvesConflicts = (pr: Conflicted, data: Watched) =>
  handlesConflicts(pr, data) &&
  solverOf(pr, data)!.conflicts!.requestIds.length < conflictLimit;

const isReviewing = ({ review }: ShownRun["steps"][number]) =>
  !!review && review !== "waiting" && review !== "skipped";

// What the task says about conflicts that came during a review or a fix, which goes on.
// `you` is set when nobody else fixes them. `data` is the overview.
export function conflictsNote(
  { pull, state, steps }: Pick<ShownRun, "pull" | "state" | "steps">,
  data: Watched & Pick<Snapshot, "prs">,
): { text: string; you: boolean } | undefined {
  if (!pull || state.kind !== "waiting") return;
  // Conflicts from before the first review are solved before it starts.
  const reviewing = state.step === "review" && steps.some(isReviewing);
  if (state.step !== "fix" && !reviewing) return;
  const url = pull.url.toLowerCase();
  const pr = data.prs.find((p) => p.url.toLowerCase() === url);
  if (!pr?.conflicts || pr.conflictsUnsure || isBeingFixed(url, data.fixes))
    return;
  const you = !solvesConflicts(pr, data);
  return {
    text:
      "The pull request also has conflicts. " +
      (you
        ? "No bot fixes them now, so you have to do it."
        : "Ducky fixes them after this step."),
    you,
  };
}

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

// The agents that did a step of a workflow.
export function agentsOf(
  {
    steps,
    conflicts,
    checks,
    blocks,
    local,
  }: Pick<ShownRun, "steps"> &
    Pick<Partial<ShownRun>, "conflicts" | "checks" | "blocks" | "local">,
  assignments: Assignment[] = [],
) {
  const ids = [
    ...steps.map((s) => s.requestId),
    ...(conflicts?.requestIds ?? []),
    ...(local?.sends ?? []),
    ...checkLaunches({ checks }),
    ...blockLaunches({ blocks }),
  ];
  return new Set(
    assignments
      .filter((a) => ids.includes(a.requestId))
      .flatMap((a) => a.agentId ?? a.existingAgentId ?? []),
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
  assignments: Assignment[] = [],
): "next" | "ready" | undefined {
  const mine = runs.filter((r) => agentsOf(r, assignments).has(agent.id));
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

const findings = (count: number) =>
  `${count} ${count === 1 ? "finding stays" : "findings stay"} open`;

// Whether a project lets Ducky merge, also what already started: the owner chose it, and
// a teammate still does the final check.
export const letsMerge = (
  sourceId: string,
  { bots, workflows }: Pick<Snapshot, "bots" | "workflows">,
) =>
  botsAt("final", workflowOf(workflows?.saved, sourceId), bots).length > 0 &&
  mergingOf(workflows?.merging, sourceId).by === "lead";

// Whether Ducky merges the next tasks of a project after the answer "Merge".
export const mergesItself = (
  sourceId: string,
  data: Pick<Snapshot, "bots" | "workflows">,
) =>
  workflowOf(data.workflows?.saved, sourceId).on && letsMerge(sourceId, data);

// Whether the Chief of Staff answers the blocked agents of a project.
export function answersItself(
  sourceId: string,
  { bots, workflows }: Pick<Snapshot, "bots" | "workflows">,
) {
  const { final, on } = workflowOf(workflows?.saved, sourceId);
  return (
    on &&
    answererOf(workflows?.answering, sourceId) === "lead" &&
    !!chiefOf(bots, sourceId, final)
  );
}

// Who merged the pull request of a workflow after its final check, if someone did.
export function mergerOf(run: Pick<ShownRun, "checks">) {
  const last = lastCheck(run);
  const state = last && checkState(last);
  return state?.kind === "merged" ? state.by : undefined;
}

// Whether its bots work on it in Ducky, and the code service has nothing of it yet.
export const isReviewedHere = ({
  local,
  pull,
  state,
}: Pick<ShownRun, "local" | "pull" | "state">) =>
  !!local &&
  !pull &&
  state.kind === "waiting" &&
  ["commit", "review", "fix", "open"].includes(state.step);

export const reviewedHereNote = "In review on this Mac";

// The end of a task without a code service, and how it ended since.
export const finishedHere = "Finished on this Mac";

export const endedAs = {
  you: "You said that it is done.",
  branch: "The default branch has this work.",
} as const;

// What to say about a workflow, in a list and on its task.
export function runLabel(run: ShownRun): {
  tone: string;
  label: string;
  detail?: string;
} {
  const { state, steps, pull, checks } = run;
  const by = mergerOf(run);
  const { done, stays } = run.local ?? {};
  if (done) return { tone: "passed", label: "Done", detail: endedAs[done.by] };
  // It is over, and not stopped.
  if (by)
    return {
      tone: "passed",
      label: by === "ducky" ? "Merged by Ducky" : "Merged by you",
      detail: lastCheck(run)?.answer?.reason,
    };
  switch (state.kind) {
    case "ready": {
      const answer = finalAnswer(run);
      if (stays && answer?.kind !== "asks")
        return {
          tone: "passed",
          label: finishedHere,
          detail: [
            answer?.reason,
            state.open && findings(state.open) + ".",
            state.note,
            "No CI.",
          ]
            .filter(Boolean)
            .join(" "),
        };
      if (answer?.kind === "asks")
        return {
          tone: "waiting",
          label: "Needs you",
          detail: answer.question ?? answer.reason,
        };
      if (answer)
        return {
          tone: "passed",
          label: "Ready to merge",
          detail: answer.reason,
        };
      return {
        tone: "passed",
        label: "Ready for you",
        detail:
          [
            state.open === undefined
              ? ""
              : state.open
                ? findings(state.open) + "."
                : "No finding is open.",
            state.note,
            state.solved &&
              (steps.some((s) => s.id === "review")
                ? "Conflicts were solved after the review."
                : "Its conflicts were solved."),
          ]
            .filter(Boolean)
            .join(" ") || undefined,
      };
    }
    case "stopped":
      return {
        tone: "waiting",
        label: "Workflow stopped",
        detail: state.reason,
      };
    case "waiting": {
      const last = lastCheck({ checks });
      const checking = last && checkState(last).kind;
      const at = {
        code: "Writing the code",
        commit: "Committing the work",
        open: "Opening the pull request",
        review: pull ? `Reviewing #${pull.number}` : "Reviewing",
        fix: "Fixing the findings",
        final:
          checking === "sent"
            ? isAsked(last!)
              ? "Asking a reviewer"
              : "Finishing the work"
            : checking === "merge" || checking === "merging"
              ? // Ducky merges nothing there.
                run.local?.stays
                ? "Finishing the work"
                : "Merging"
              : "Final check",
        conflicts: "Fixing conflicts",
      }[state.step];
      if (state.project === "checking")
        return {
          tone: "running",
          label: "Checking its project again",
          detail: state.note,
        };
      const asks = askingBlock(run)?.asks;
      if (asks)
        return {
          ...{ tone: "waiting", label: "Needs you" },
          detail: asks.question ?? asks.reason,
        };
      if (isLooked(run))
        return { tone: "running", label: lookingNote, detail: state.note };
      const again = restarting(run)
        ? "Its agent failed or ended too early, so Ducky started it again."
        : undefined;
      const needsOwner = state.you || state.project;
      const here = isReviewedHere(run);
      return {
        tone: needsOwner ? "waiting" : "running",
        label: needsOwner ? "Waits for you" : here ? reviewedHereNote : at,
        detail: state.note ?? again ?? (here ? at + "." : undefined),
      };
    }
  }
}

// Whether its agent only looks for a proof. A text of the owner is other work.
const isAsked = (check: Check) => {
  const state = checkState(check);
  return !!askOf(check) && state.kind === "sent" && state.text === undefined;
};

// What each step of a workflow became.
export function stepState(run: ShownRun, id: StepId) {
  const { local, result, state, steps } = run;
  if (id === "final" && state.kind !== "ready") {
    if (state.step !== "final") return "next";
    // The owner ended work that was ready, so its last check has an answer.
    if (local?.done && lastCheck(run)?.answer) return "done";
    return state.kind === "stopped" ? "stopped" : "now";
  }
  if (state.kind === "ready" || result) {
    const { fixed } = state.kind === "ready" ? state : result!;
    // Without a finding, nobody had to fix anything.
    return id === "fix" && !fixed ? "skipped" : "done";
  }
  // The owner can open the pull request during the review.
  if (id === "open" && run.local && run.pull) return "done";
  const place = steps.findIndex((s) => s.id === id);
  // A reviewer started after the fix, so it does not come again.
  const { earlier } = steps[place] ?? {};
  if (earlier && state.step !== "fix") return earlier;
  // They are solved before the review starts.
  if (state.step === "conflicts")
    return run.local || ["code", "open"].includes(id) ? "done" : "next";
  const own = steps.findIndex((s) => s.id === state.step);
  // When nobody fixes the findings, that step is not in the list. It follows the review.
  const at =
    own < 0 && state.step === "fix"
      ? steps.findLastIndex((s) => s.id === "review") + 0.5
      : own;
  if (place < at) return "done";
  if (place > at) return "next";
  return state.kind === "stopped" ? "stopped" : "now";
}
