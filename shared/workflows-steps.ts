import { codeName } from "../services/index.ts";
import { folderRepository } from "../services/none/index.ts";
import { bothNames, nameBlanks } from "./branches.ts";
import { hasCode } from "./tasks.ts";
import { pullAt } from "./links.ts";
import { partsFor } from "./parts.ts";
import {
  launchBranch,
  launchPrompt,
  taskWriters,
  worktreeBlank,
} from "./launch.ts";
import { commitPrompt, localBlanks } from "./local.ts";
import { likeApproved } from "./project-first.ts";
import { publishPrompt } from "./publish.ts";
import { type Bot } from "./schema/bots.ts";
import { type Commenter } from "./schema/comments.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
  type NextSteps,
} from "./schema/launch.ts";
import { type Part } from "./schema/parts.ts";
import { canPost, profileOf, type ProfileId } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type Task } from "./schema/tasks.ts";
import { author, type Run, type Workflow } from "./schema/workflows.ts";
import {
  botsAt,
  comparesDesign,
  firstWorkflow,
  healerOf,
  reviewUse,
  workflowOf,
} from "./workflows-bots.ts";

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
// can have a number. `remote` is its name on the code service.
export const fillBranch = (
  prompt: string,
  runId: string,
  branch: string,
  remote = branch,
) =>
  prompt
    .replaceAll(launchBranch(runId), branch)
    .replaceAll(nameBlanks.remote, () => remote)
    // Only two different names need this line, which an agent elsewhere has in other words.
    .replace(bothNames(branch, branch) + "\n", "")
    .replace(bothNames(branch, branch, "elsewhere") + "\n", "");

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
    parts,
    project,
    tasks = [],
    updates,
  }: {
    // It brings merged code into the branch, before the pull request.
    updates?: true;
    project: DuckyProject;
    // The task, when only Ducky has its text.
    tasks?: Task[];
    branch: string;
    base: string;
    // The branch, when the bots review in Ducky.
    inDucky?: string;
    // The launch of the fix, which gets the findings.
    fix?: string;
    // What an Architect reviews.
    parts?: Part[];
    existingAgentId?: string;
  },
) {
  const url = pullAt(project.repository, unknown.prNumber);
  const data = {
    agents: [],
    errors: {},
    findings: [{ url, open: [unknown.finding], requestId: fix }],
    projects: [project],
    prs: [
      {
        ...{ number: unknown.prNumber, title: "", url, branch },
        remote: hasCode(project) ? nameBlanks.remote : undefined,
        ...{ baseRefName: base, headRefOid: unknown.revision },
        // A workflow only goes on with a pull request of the same repository.
        isCrossRepository: false,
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
      updates ||
      canPost(step.profile) ||
      ["findings-fixer", "review-fixer"].includes(step.profile));
  const filled = {
    ...step,
    existingAgentId,
    prNumber: alone ? undefined : unknown.prNumber,
    revision: unknown.revision,
  };
  const { shares } = profileOf(step.profile);
  const prompt = launchPrompt(filled, data, shares, inDucky, parts);
  return withBlanks(
    alone ? prompt.replaceAll(unknown.revision, localBlanks.commit) : prompt,
  );
}

// The final check of a run as the owner approved it, with the rules of this release. The
// rules can change between the approval and the check. One that was approved before the
// project came first keeps its words: the fixer that the owner approved with it may not publish
// what the new check asks for.
export function currentCheck(
  { id, next }: Pick<Run, "id" | "next">,
  linked: DuckyProject,
  base = "",
  tasks?: Task[],
) {
  const { prompt: approved, ...check } = next.final!.check;
  const branch = launchBranch(id);
  return {
    ...check,
    prompt: likeApproved(
      approved,
      promptWithBlanks(
        { ...check, requestId: id },
        {
          ...{ project: asStarted(next, linked), branch, base, tasks },
          inDucky: next.local && branch,
        },
      ),
    ),
  };
}

// What the owner asked the author to do with improvements, once the workflow ended. It goes to
// who fixes the findings, with the rules of this release. The prompt has a blank for what is
// asked. One that was approved before the project came first keeps its words, so it gives no
// permission that the owner did not read.
export function improvementStep(
  { id, next }: Pick<Run, "id" | "next">,
  linked: DuckyProject,
  base = "",
  tasks?: Task[],
): Omit<ApprovedLaunch, "requestId"> {
  const { prompt: approved, requestId: _, ...fix } = next.fix!;
  const step = { ...fix, profile: "final-fixer" as const };
  return {
    ...step,
    prompt: likeApproved(
      approved,
      promptWithBlanks(
        { ...step, requestId: id },
        {
          ...{ project: asStarted(next, linked), base, tasks },
          branch: launchBranch(id),
          existingAgentId: step.bot ? undefined : "author",
        },
      ),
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

// Why no step of this project can wait for code that is not merged yet.
export const whyNoCodeWait = (
  project: Pick<DuckyProject, "repository" | "sourceId">,
  {
    bots,
    inDucky,
    workflows,
  }: { bots?: Bot[]; inDucky: boolean; workflows?: Workflow[] },
) => {
  if (!hasCode(project))
    return "This project has no code service, so nothing can wait for the code of a step.";
  if (!inDucky)
    return `This project reviews on ${codeName()}, so a step cannot wait for code that is not merged. Wait for the merge instead.`;
  const workflow = followedBy(project, workflows);
  if (!workflow.on || !botsAt("review", workflow, bots).length)
    return "Nobody reviews in this project, so Ducky does not know when the code is ready. Wait for the merge instead.";
};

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
    partOf,
    tasks,
  }: {
    workflow: Workflow;
    // The whole task, when this one is a sub task.
    partOf?: string;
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
      // Whether this task can start from code that is not merged yet.
      update?: boolean;
    };
  },
  // Without it, each prompt is empty: only who does what.
  writes = true,
): NextSteps {
  const { repository } = project;
  // Every step is on the computer of the launch.
  const where = request.computer && { computer: request.computer };
  const branch = launchBranch(request.requestId);
  const reviewers = botsAt("review", workflow, bots).filter(
    (bot) => ids.review[bot.id],
  );
  // Another reviewer of this task can have a part of the Architect.
  const parts = partsFor(reviewers.map((bot) => reviewUse(workflow, bot)));
  const stays = !hasCode(project);
  const inDucky = stays || (local && reviewers.length > 0) ? branch : undefined;
  const prompted = (
    step: LaunchRequest,
    existingAgentId?: string,
    updates?: true,
  ) => ({
    ...step,
    prompt: writes
      ? promptWithBlanks(step, {
          ...{ project, branch, base, inDucky, existingAgentId, tasks },
          ...{ fix: ids.fix, parts, updates },
        })
      : "",
  });
  const byBot = (
    requestId: string,
    bot: Bot,
    profile: ProfileId,
    more?: Partial<LaunchRequest>,
    updates?: true,
  ) =>
    prompted(
      {
        requestId,
        projectId: request.projectId,
        ...where,
        taskId: request.taskId,
        profile,
        ...bot.settings,
        bot: { id: bot.id, instructions: bot.instructions },
        includeRelated: false,
        instructions: "",
        ...more,
      },
      undefined,
      updates,
    );
  const [fixer] = botsAt("fix", workflow, bots);
  const [solver] = botsAt("conflicts", workflow, bots);
  const [lead] = ids.final ? botsAt("final", workflow, bots) : [];
  const healer = healerOf(workflow, bots);
  // The agent that writes the code. It keeps its own setup.
  const byAuthor = (requestId: string, profile: ProfileId, updates?: true) =>
    prompted(
      {
        requestId,
        orchestrator: request.orchestrator,
        projectId: request.projectId,
        ...where,
        profile,
        provider: request.provider,
        instructions: "",
      },
      "author",
      updates,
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
        prompt: writes
          ? commitPrompt(branch, base, stays, request.computer)
          : "",
        ...(stays && { stays: true as const }),
      },
    }),
    ...(ids.update &&
      inDucky &&
      !stays && {
        update: {
          author: anyTime(byAuthor(request.requestId, "conflict-fixer", true)),
          fixer:
            solver &&
            anyTime(
              byBot(
                ...([request.requestId, solver, "conflict-fixer"] as const),
                ...([{}, true] as const),
              ),
            ),
        },
      }),
    open:
      workflow.openPR && !stays
        ? {
            requestId: ids.open,
            prompt: !writes
              ? ""
              : publishPrompt(
                  {
                    ...{ repository, branch, base, files: 0, draft: false },
                    asks: true,
                    ...{ taskId: request.taskId, partOf },
                    reviewed: inDucky
                      ? {
                          summary: local?.summary
                            ? localBlanks.summary
                            : undefined,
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
            reviewUse(workflow, bot),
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
          cleanup: request.cleanup,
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
