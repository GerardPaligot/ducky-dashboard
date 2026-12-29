import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { fillApproved, reviewsArchitecture } from "../shared/architecture.ts";
import { botProblem } from "../shared/bots.ts";
import { chatJobs, onlyFromProject } from "../shared/chat.ts";
import { isFixing } from "../shared/conflicts.ts";
import { endBlanks } from "../shared/completions.ts";
import { fillFile, fillOpinion } from "../shared/designs.ts";
import { checkLaunches } from "../shared/final.ts";
import {
  accountFor,
  authorReasons,
  canFixFeedback,
  eligibleAgents,
  fillWorktree,
  isLaunchBranch,
  lacksInstructions,
  launchBranch,
  launchName,
  launchPrompt,
  unreadCommenter,
  worktreeReasons,
  longestPrompt,
  withoutSkill,
} from "../shared/launch.ts";
import { reviewedHere } from "../shared/local.ts";
import { repairUses } from "../shared/health.ts";
import { markerOf } from "../shared/marker.ts";
import { linksTask } from "../shared/links.ts";
import { applyUses } from "../shared/lessons.ts";
import { agentName, lessonsName, plain, repairName } from "../shared/names.ts";
import { rulesOf } from "../shared/rules.ts";
import { type AccountChoices } from "../shared/schema/accounts.ts";
import { type AuthorOffer } from "../shared/schema/conflicts.ts";
import { type Health } from "../shared/schema/health.ts";
import {
  approvedLaunch,
  conflictLimit,
  type ApprovedLaunch,
  type Assignment,
  type NextSteps,
} from "../shared/schema/launch.ts";
import { startsOnPull } from "../shared/schema/kinds.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type ReviewPlace } from "../shared/schema/local.ts";
import { type Completion } from "../shared/schema/completions.ts";
import {
  canPost,
  profileOf,
  profiles,
  type ProfileId,
} from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type ReviewRule } from "../shared/schema/rules.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { taskContext, type Task } from "../shared/schema/tasks.ts";
import {
  orchestratorNames,
  provider,
  providerNames,
} from "../shared/schema/tools.ts";
import { talkJob } from "../shared/talks.ts";
import {
  hasCode,
  hasEveryPull,
  inProject,
  isWritten,
  ownsTask,
  taskLabel,
  isRepositoryList,
} from "../shared/tasks.ts";
import { codeName, tasksIn, tasksOf } from "../services/index.ts";
import { pausedReason, toolOff, usesTool } from "../shared/services.ts";
import { screenshotFolder } from "../shared/screenshots.ts";
import {
  forkRefused,
  refusesFork,
  reviewsInterface,
  testsProduct,
} from "../shared/testing.ts";
import {
  canFollow,
  canShare,
  showRun,
  stepsAfter,
  followedBy,
} from "../shared/workflows.ts";
import { giveDesign } from "./approved.ts";
import { expandHome } from "./config.ts";
import { accessTo, findLinked, seenBy } from "./linked.ts";
import {
  changed,
  checkFindings,
  newCommit,
  sendProblem,
  toSend,
} from "./findings.ts";
import { hashOf } from "./leads.ts";
import {
  notInDucky,
  toolErrors,
  uncheckedTools,
  unknownProject,
} from "./messages.ts";
import {
  NotStarted,
  branchOf,
  cleanCheckout,
  defaultBranch,
  describeAgents,
  noDefaultBranch,
  sourceRef,
  type Catalog,
  type Directory,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { ownerOf } from "./publish.ts";
import { Refusal } from "./refusal.ts";
import { readBroken, whyRepaired } from "./repairs.ts";
import { type Projects, type Services } from "./services.ts";
import { silent } from "./slots.ts";
import { Paused } from "./sources/gate.ts";
import { explain } from "./sources/problems.ts";
import { hideFolder } from "./specs.ts";
import { type Bots } from "./storage/bots.ts";
import { type Designs } from "./storage/designs.ts";
import { type Workflows } from "./storage/workflows.ts";
import {
  alone,
  busy,
  findTalk,
  findDesigned,
  findLocal,
  findWorktree,
} from "./worktrees.ts";

export async function context(
  services: Services,
  project: DuckyProject,
  taskId: string,
  selected: number | "all" | null = "all",
  // For a page of a project that paused something. It shows what was read last.
  older = false,
) {
  const missing = { status: 404, error: "This task is not in this project." };
  const { errors, name } = tasksIn(project.tasks);
  const data = {
    ...(await services.readProjectSources(
      project.tasks,
      project.repository,
      older ? [taskId] : [],
      undefined,
      older,
    )),
  };
  const listed = data.tasks.some((t) => t.id === taskId && !t.linkedOnly);
  const unread = data.errors[errors];
  // Its ID can already say that it is in another place, without a read.
  const inRepository = isRepositoryList(project.tasks);
  if (
    !listed &&
    !isWritten(taskId) &&
    (tasksOf(taskId).tracker !== project.tasks.tracker ||
      (inRepository && !ownsTask(project, taskId)))
  )
    return missing;
  // A restricted task hides the whole list, so this one must not show alone.
  if (!listed && !inRepository && unread) return { status: 502, error: unread };
  const isHeld = !!project.services.tasks.pausedAt;
  const known = data.tasks.find((t) => t.id === taskId);
  if (isHeld && !known) throw new Paused("tasks");
  const task =
    isHeld && known
      ? known
      : await services
          .readTaskDetail(
            taskId,
            project.repository,
            listed ? undefined : project.tasks,
          )
          .catch((error: unknown) => {
            throw error instanceof Refusal
              ? error
              : new Refusal(
                  502,
                  "Ducky could not read this task. " + explain(name, error),
                );
          });
  if (task.id !== taskId) return missing;
  // The lists do not hold every task, so the task itself says where it belongs.
  if (!listed) {
    if (!inProject(task, project)) return missing;
    data.tasks = [
      ...data.tasks.filter((t) => t.id !== taskId),
      { ...task, linkedOnly: true },
    ];
  }
  const linked = selected
    ? await services.readTaskPRs(
        task,
        project.repository,
        data.prs,
        selected === "all" ? undefined : selected,
      )
    : { prs: [], problem: undefined };
  return {
    data,
    detail: taskContext.parse({ task, ...linked }),
    problem: linked.problem,
  };
}

const unreadPull = (repository: string, problem = "") =>
  `Ducky could not read the pull request on ${codeName(repository)}. ${problem}`.trim();

type Failure = { status: number; body: { error: string } };

export async function readAccounts(
  orchestrator: Orchestrator,
  provider: GlobalRequest["provider"],
): Promise<AccountChoices["accounts"] | Failure> {
  const accounts = await orchestrator.accounts(provider).catch(() => null);
  return (
    accounts ?? {
      status: 502,
      body: {
        error: `Ducky could not read the ${providerNames[provider]} accounts in ${orchestratorNames[orchestrator.id]}. Check that it is running.`,
      },
    }
  );
}

export async function chooseAccount(
  orchestrator: Orchestrator,
  projects: Projects,
  sourceId: string,
  request: Pick<GlobalRequest, "orchestrator" | "provider" | "account">,
  // A planned start tries again when the tool could not check the account.
  planned = false,
): Promise<string | Failure> {
  const accounts = await readAccounts(orchestrator, request.provider);
  if (!Array.isArray(accounts)) return accounts;
  const wanted = accounts.find((a) => a.id === request.account);
  if (planned && wanted?.unread)
    return {
      status: 502,
      body: {
        error: `${orchestratorNames[orchestrator.id]} could not check this ${providerNames[request.provider]} account. Try again.`,
      },
    };
  const preferred = projects.preferredAccount(sourceId, request);
  return (
    accountFor({ accounts, preferred }, request.account)?.id ?? {
      status: 409,
      body: {
        error: `Choose a ${providerNames[request.provider]} account that is signed in.`,
      },
    }
  );
}

export async function validateModel(
  orchestrator: Orchestrator,
  {
    provider,
    model,
    reasoning,
  }: Pick<GlobalRequest, "provider" | "model" | "reasoning">,
  account?: string,
) {
  if (!model && !reasoning) return;
  const choices = await orchestrator
    .models(provider, account)
    .catch(() => null);
  if (!choices)
    return {
      status: 502,
      body: {
        error: `Could not check the model in ${orchestratorNames[orchestrator.id]}. Refresh the model list.`,
      },
    };
  const selected = choices.find((m) => m.id === model);
  if (
    !selected ||
    (reasoning && !selected.thinkingOptionIds.includes(reasoning))
  )
    return {
      status: 400,
      body: {
        error:
          "This model or reasoning level is not available. Choose another one.",
      },
    };
}

// Before the start, in a tool that cannot name an agent with it. Ducky stores no title,
// so it keeps only a hash of the name.
export function expectName(
  { namesAtStart }: Orchestrator,
  projects: Projects,
  requestId: string,
  name: string,
) {
  if (!namesAtStart) projects.expectName(requestId, hashOf(plain(name)));
}

// Names an agent that just started, in the same tools. Nothing else depends on it, so
// after a failure the page only says that the name was not set.
export async function nameAgent(
  { namesAtStart, rename }: Orchestrator,
  projects: Projects,
  {
    requestId,
    agentId,
    name,
  }: Record<"requestId" | "agentId" | "name", string>,
) {
  if (namesAtStart) return;
  try {
    await rename(agentId, name);
  } catch {
    return;
  }
  projects.setNamed(requestId);
}

// The agents of a project that can receive a message now.
export const readyAgents = async (
  projects: Projects,
  project: DuckyProject,
  catalog: Catalog,
  assignments: Assignment[],
  failed = false,
) =>
  eligibleAgents(
    {
      ...{ tasks: [], prs: [], issues: [], errors: {} },
      projects: [project],
      assignments,
      publications: projects.publications(),
      agents: await describeAgents(catalog, project.sourceId),
    },
    project.id,
    failed,
  );

// Finds the agent that wrote a pull request, if it can work on it now. The page only
// shows it. The launch checks the agent again.
export async function findAuthor(
  services: Pick<Services, "git" | "readBranch">,
  projects: Projects,
  project: DuckyProject,
  catalog: Catalog,
  { branch }: PR,
  // For a message that is about to be sent. It must not block itself.
  sending?: string,
): Promise<AuthorOffer> {
  if (catalog.errors.length) return { reason: uncheckedTools(catalog) };
  const agents = await describeAgents(catalog, project.sourceId);
  const assignments = projects
    .allAssignments()
    .filter((a) => a.requestId !== sending);
  const first = assignments.find(
    (a) => !a.existingAgentId && isLaunchBranch(a.requestId, branch),
  );
  const guests = new Set(
    assignments.filter((a) => a.worktreeId).map((a) => a.agentId),
  );
  const author =
    agents.find((a) => a.id === first?.agentId) ??
    ownerOf(
      agents.filter((a) => a.branch === branch && !guests.has(a.id)),
      assignments,
    );
  if (!author?.workspace) return { reason: authorReasons.unknown };
  if (["running", "waiting"].includes(author.status))
    return { reason: authorReasons.working };
  if (busy(catalog, author.workspace.id, assignments, projects.publications()))
    return { reason: authorReasons.occupied };
  const ready = await readyAgents(projects, project, catalog, assignments);
  if (!author.cwd || !ready.some((a) => a.id === author.id))
    return { reason: authorReasons.unavailable };
  if (author.branch !== branch) return { reason: authorReasons.branch };
  const { git } = services;
  try {
    const cwd = expandHome(author.cwd);
    if (await git.uncommitted(cwd)) return { reason: authorReasons.dirty };
    const head = await git.head(cwd);
    if (
      (await git.beyondOrigin(cwd, head)) &&
      !(await services.readBranch(project.repository, branch, head, "fresh"))
        .pushed
    )
      return { reason: authorReasons.unsent };
  } catch {
    return { reason: authorReasons.unreadable };
  }
  return { id: author.id };
}

// What differs for a launch that was approved earlier.
export type Planning = {
  // Checks everything and starts nothing.
  check?: true;
  // Runs just before the start, with no wait in between, and again when a tool
  // made the launch wait for its turn. A reason refuses it.
  gate?: () => string | undefined;
  // The owner asked to send the prompt as it was approved.
  asApproved?: true;
  // The bot was checked when the owner approved it. It may have changed since.
  approvedBot?: boolean;
  // The steps that follow it were checked then too.
  approvedSteps?: true;
  // The reviewers that the owner wants for this task in any case.
  always?: string[];
  // When its reviewers are needed, as the owner approved it. Without them, the rules of
  // the project count.
  rules?: ReviewRule[];
  // Ducky starts it without a click.
  planned?: true;
  // The workflow that starts it, and the branch of its pull request. No task has to
  // link it yet, and one from another branch is refused.
  workflow?: string;
  branch?: string;
  // Only for a step of a workflow before its pull request: the branch of the work, the title
  // of its task and the worktree of its author. The revision is a commit of that branch.
  local?: { branch: string; title: string; place?: string };
  // Completes the prompt of a review of the owner that writes in Ducky, for this task.
  fillReview?: (requestId: string, prompt: string, runId: string) => string;
  // Adds to the prompt how its agent reports, for the first launch of a repair or of rules.
  // Its agent also opens the pull request.
  fillReport?: (
    requestId: string,
    prompt: string,
    profile: ProfileId,
  ) => string;
  // The commit of the base branch, for a fix of conflicts.
  baseRevision?: string;
  // The robot comments that its prompt names.
  sending?: number[];
  // Completes the prompt just before the start. What it adds is only for the agent, so
  // it is in no record.
  fill?: (prompt: string) => string;
  // Gives the agent of a task the key to say how the task ended, and remembers the task.
  fillEnd?: (
    task: Pick<Completion, "id" | "projectId" | "title"> & { taskId?: string },
    prompt: string,
  ) => string;
  // When the owner clicked.
  askedAt?: string;
  // Since when it waited for a place.
  readyAt?: string;
  // Only for the design of a task. No other start may have a part in one.
  design?: {
    // The file, for the prompt.
    file: string;
    // For the teammate who challenges it: the file of the opinion.
    opinion?: string;
    // For everyone but the builder: its launch, which names the branch.
    branchOf?: string;
    // Keeps the design or the opinion with its launch. The answer undoes it.
    keep?: () => () => void;
    // Why this is not the design that the owner saw.
    refuse?: () => Promise<string | undefined>;
  };
  // Only for an agent that got no answer yet, or whose design changes: the title of its task.
  // The message to it goes only to the agent that did nothing since `updatedAt`. With
  // `reply`, it still waits inside its turn, and its tool takes these answers.
  blocked?: {
    title: string;
    updatedAt?: string;
    reply?: { id: string; answers: Record<string, string> };
  };
  // Only for the conversation of a task: its title, and the worktree of who writes the code.
  talk?: { title: string; place?: string };
  // Only to learn from the reviews of a project.
  learns?: true;
  // Only to write the rules that the owner accepted.
  lesson?: {
    value: Lesson;
    // Marks them as applied by this launch. The answer undoes it.
    keep: () => () => void;
  };
};

// Tells whether the instructions of a bot changed, and nothing about them.
const instructionsOf = ({ bot }: Pick<ApprovedLaunch, "bot">) =>
  bot && hashOf(bot.instructions.trim()).slice(0, 12);

// The worktree of the pull request cannot be shared now.
class NotShared extends NotStarted {
  readonly reason: string;
  constructor(reason: string) {
    super("Nothing was started. " + reason);
    this.reason = reason;
  }
}

// The final check has none yet, because each start of it gets a new one.
export const stepIds = ({ local, open, review, fix, conflicts }: NextSteps) => [
  ...[local, open, ...(review ?? []), fix].flatMap(
    (step) => step?.requestId ?? [],
  ),
  ...(conflicts?.requestIds ?? []),
];

const newSteps = "The workflow changed. Check the next steps again.";

// The conversations of tasks that can get a message now. They only read, so it does not
// matter who else works in their worktree.
const readyTalks = async (catalog: Catalog, sourceId: string) =>
  (await describeAgents(catalog, sourceId)).flatMap((agent) => {
    const { data } = provider.safeParse(agent.provider.split("/")[0]);
    return data && agent.talk && !["running", "waiting"].includes(agent.status)
      ? [{ ...agent, provider: data }]
      : [];
  });

// The agents that wait for an answer inside their turn.
const askingAgents = async (catalog: Catalog, sourceId: string) =>
  (await describeAgents(catalog, sourceId)).flatMap((agent) => {
    const { data } = provider.safeParse(agent.provider.split("/")[0]);
    return data && agent.status === "waiting"
      ? [{ ...agent, provider: data }]
      : [];
  });

// Why the steps that follow this launch are not the ones that the owner saw.
async function checkSteps(
  services: Services,
  projects: Projects,
  bots: Bots,
  workflows: Workflows,
  project: DuckyProject,
  request: ApprovedLaunch,
  // What the pull request says about a review in Ducky.
  place: ReviewPlace,
  // The task, when only Ducky has its text.
  tasks: Task[],
): Promise<{ status: number; error: string } | undefined> {
  const { local, open, review, fix, final, conflicts } = request.workflow!;
  const refuse = (status: number, error: string) => ({ status, error });
  const base = await defaultBranch(services.git, project.sourceId);
  if (!base) return refuse(409, noDefaultBranch(hasCode(project)));
  let comments;
  if (review?.some((r) => r.comments))
    try {
      comments = await services.readCommenter(project.repository);
    } catch (error) {
      return refuse(
        502,
        unreadCommenter(project.repository) +
          " " +
          explain(codeName(project.repository), error),
      );
    }
  const workflow = followedBy(project, workflows.list());
  const expected = stepsAfter(request, {
    ...{ workflow, tasks, bots: bots.list(), project, comments },
    base: branchOf(base),
    // A repair, and the rules of the project, have their pull request first.
    local:
      local && !request.repair && !request.lessons
        ? { summary: place.summary }
        : undefined,
    ids: {
      commit: local?.requestId,
      open: open?.requestId ?? "",
      // The owner can leave some out for one task, but cannot add one.
      review: Object.fromEntries(
        (review ?? []).map((r) => [r.bot?.id, r.requestId]),
      ),
      withDesign: (review ?? []).flatMap((r) =>
        r.withDesign && r.bot ? [r.bot.id] : [],
      ),
      fix: fix?.requestId ?? "",
      conflicts: conflicts?.requestIds ?? [],
      final: final && { byYou: final.byYou },
    },
  });
  // Without the fields that are absent.
  const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
  if (
    !workflow.on ||
    !isDeepStrictEqual(plain(expected), plain(request.workflow))
  )
    return refuse(409, newSteps);
}

export async function launch(
  services: Services,
  projects: Projects,
  bots: Bots,
  workflows: Workflows,
  designs: Pick<Designs, "all">,
  everything: Catalog,
  everyAnswer: Directory,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  value: unknown,
  planning: Planning = {},
) {
  const error = (status: number, error: string) => ({
    status,
    body: { error },
  });
  const ok = (assignment: Assignment, accountChanged?: boolean) => ({
    status: 200,
    body: { assignment, accountChanged },
  });
  const parsed = approvedLaunch.safeParse(value);
  if (!parsed.success)
    return error(400, "Check the launch options and instructions.");
  const request = parsed.data;
  const {
    requestId,
    projectId,
    taskId,
    prNumber,
    revision,
    profile,
    comments,
    prompt,
    repair,
    lessons,
  } = request;
  const longest = longestPrompt(taskId);
  if (prompt.length > longest)
    return error(400, "Check the launch options and instructions.");
  if (chatJobs.includes(profile)) return error(400, onlyFromProject);
  const checks = profile === "final-checker";
  const finishes = profile === "final-fixer";
  const { blocked } = planning;
  const looks = profile === "block-checker" || profile === "result-checker";
  const approves = profile === "design-checker";
  const replies = profile === "block-fixer";
  // Messages to the conversation of the task.
  const tells = checks || looks || approves;
  // Its agent says itself how the task ended.
  const ends = !!taskId && prompt.includes(endBlanks.key);
  if (ends && !planning.fillEnd)
    return error(400, "Start this agent from its task.");
  if (
    ((checks || finishes) && !planning.workflow) ||
    (looks || approves || replies) !== !!blocked ||
    (tells && !request.existingAgentId)
  )
    return error(400, "Only the workflow of a task starts this.");
  const { talk } = planning;
  if ((profile === talkJob) !== !!talk)
    return error(400, "Start this conversation from its task.");
  // Only the design engine knows who starts first.
  if (request.designer || (request.design && !planning.design))
    return error(400, "Start a design from the form of a task.");
  const targets = [
    ...[taskId, prNumber, revision, request.design],
    ...[request.existingAgentId, request.worktreeId],
  ];
  const learns = profile === "lesson-finder";
  if (
    learns &&
    (!planning.learns || [...targets, repair, lessons].some(Boolean))
  )
    return error(
      400,
      "Learn from the reviews in the Workflow tab of a project.",
    );
  // The final check of this work names it too.
  const applied = lessons && !planning.workflow ? planning.lesson : undefined;
  if (lessons && !planning.workflow) {
    if (!applyUses.includes(profile) || [...targets, repair].some(Boolean))
      return error(
        400,
        "Only a new agent that writes code can write the rules of the project.",
      );
    if (applied?.value.id !== lessons || applied.value.projectId !== projectId)
      return error(
        409,
        "These rules are not there any more. Refresh the page.",
      );
    if (planning.check || planning.planned)
      return error(400, "The rules are applied at once, so not planned.");
  }
  if (repair) {
    if (!repairUses.includes(profile) || targets.some((other) => other))
      return error(
        400,
        "Only a new agent that writes code can repair the default branch.",
      );
    if (planning.check || planning.planned)
      return error(400, "A repair starts at once, so it cannot be planned.");
  }
  // It works in the worktree of the design.
  const inDesign = !!request.design && request.design.kind !== "write";
  const project = findLinked(projects, everything, projectId);
  if ("status" in project) return project;
  const catalog = seenBy(project, everything);
  // An agent of any tool can work in the checkout or on the branch of this launch.
  const directory = async () => seenBy(project, await everyAnswer("every"));
  const source = catalog.sources.find(
    (d) => d.project.id === project.sourceId,
  )!;
  const digest = createHash("sha256")
    .update(JSON.stringify(request))
    .digest("hex");
  const replay = () => {
    const previous = projects.previous(requestId, digest);
    if (previous === null)
      return error(409, "This launch ID was already used.");
    if (previous) return ok(previous);
  };
  const existing = replay();
  if (existing) return existing;
  if (!request.existingAgentId && !usesTool(project, request.orchestrator))
    return error(409, toolOff(request.orchestrator, project));
  const paused = pausedReason(
    project,
    ...(taskId ? (["tasks"] as const) : []),
    ...(prNumber || planning.local || repair || learns || applied || talk
      ? (["code"] as const)
      : []),
  );
  if (paused) return error(502, paused);
  const undecided = applied && planning.gate?.();
  if (undecided) return error(409, undecided);
  const { local } = planning;
  // Who works on the branch of a task that has no pull request yet.
  const fixesHere = !!local && profileOf(profile).edits;
  if (
    !prNumber &&
    !local &&
    (revision || profiles.find((p) => p.id === profile)?.requiresPR)
  )
    return error(400, "Select a linked pull request.");
  if (lacksInstructions(request)) return error(400, "Enter instructions.");
  const changedBot =
    !planning.approvedBot && botProblem(request, project.sourceId, bots.list());
  if (changedBot) return error(409, changedBot);
  if (comments && (!canPost(profile) || !revision))
    return error(
      400,
      "Only a review of a pull request on a known revision can post comments.",
    );
  const { existingAgentId, worktreeId } = request;
  const findings = profile === "findings-fixer" && !local;
  if (findings && (!existingAgentId || !revision || taskId))
    return error(
      400,
      "Send the findings of a pull request to the agent that wrote it.",
    );
  if (worktreeId && (existingAgentId || !(prNumber || inDesign)))
    return error(
      400,
      "Only a new agent on a pull request can share a worktree.",
    );
  if (
    existingAgentId &&
    (request.account || request.model || request.reasoning)
  )
    return error(
      400,
      "Existing agents keep their current account, model and reasoning.",
    );
  if (request.workflow) {
    if (!canFollow(request))
      return error(
        400,
        "Only a new agent that writes code from a task can follow the workflow.",
      );
    const { conflicts } = request.workflow;
    if (conflicts && conflicts.requestIds.length !== conflictLimit)
      return error(400, "Check the launch options and instructions.");
    const ids = stepIds(request.workflow);
    const others = workflows
      .runs()
      .flatMap((run) => [...stepIds(run.next), ...checkLaunches(run)]);
    if (
      new Set([requestId, ...ids]).size <= ids.length ||
      others.some((id) => ids.includes(id)) ||
      ids.some((id) => projects.assignment(id) ?? projects.publication(id))
    )
      return error(409, "This launch ID was already used.");
    const refused =
      !planning.approvedSteps &&
      (await checkSteps(
        ...([services, projects, bots, workflows, project, request] as const),
        workflows.placeOf(project.sourceId),
        services.writtenTasks(request.taskId),
      ));
    if (refused) return error(refused.status, refused.error);
  }
  const { branch } = planning;
  const conflicts = profile === "conflict-fixer";
  // A workflow reads the pull request again and decides again, instead of asking the
  // owner to do it.
  const solving =
    (conflicts || checks || finishes) && !!planning.workflow && !planning.local;
  const stale =
    solving ||
    replies ||
    tells ||
    local ||
    (planning.workflow && canPost(profile))
      ? 502
      : 409;
  const isOurs = (found?: PR) =>
    found?.branch === branch && found?.isCrossRepository === false;
  let data: Pick<Snapshot, "tasks" | "prs" | "errors">;
  let pr: PR | undefined;
  let broken: Health | undefined;
  let title = "";
  if (solving) {
    // The pull request can stay open after its task is completed, and then no list
    // holds the task. The approved prompt needs nothing from it.
    data = { tasks: [], prs: [], errors: {} };
    try {
      pr = await services.readOpenPR(project.repository, prNumber!);
    } catch (problem) {
      return error(
        502,
        unreadPull(
          project.repository,
          explain(codeName(project.repository), problem),
        ),
      );
    }
  } else if (talk) {
    // Its work knows the task, which can be completed since.
    data = { tasks: [], prs: [], errors: {} };
    title = talk.title;
  } else if (blocked) {
    // Its workflow knows the task, which can be completed since.
    data = { tasks: [], prs: [], errors: {} };
    title = blocked.title;
  } else if (local) {
    data = { tasks: [], prs: [], errors: {} };
    title = local.title;
  } else if (repair) {
    broken = await readBroken(services, project.repository, repair);
    data = { tasks: [], prs: [], errors: {} };
    title = repairName;
  } else if (learns || applied) {
    data = { tasks: [], prs: [], errors: {} };
    title = lessonsName;
  } else if (taskId) {
    const result = await context(
      services,
      project,
      taskId,
      branch ? null : (prNumber ?? null),
    );
    if ("error" in result) return error(result.status, result.error);
    data = result.data;
    title = result.detail.task.title;
    if (prNumber && !result.detail.prs.length && result.detail.partial)
      return error(502, unreadPull(project.repository, result.problem));
    pr = result.detail.prs.find((p) => p.number === prNumber);
    if (branch)
      try {
        pr = await services.readOpenPR(project.repository, prNumber!);
      } catch (problem) {
        return error(
          502,
          unreadPull(
            project.repository,
            explain(codeName(project.repository), problem),
          ),
        );
      }
  } else {
    if (!prNumber || !revision || (!findings && !startsOnPull(profile)))
      return error(400, "Choose a project PR to review or fix.");
    data = await projectSnapshot(project, catalog);
    let problem: string | undefined;
    const found = await services
      .readOpenPR(project.repository, prNumber)
      .catch((error: unknown) => {
        problem = explain(codeName(project.repository), error);
      });
    // An older list must not decide what a change does.
    if (problem) return error(502, unreadPull(project.repository, problem));
    if (
      !(branch && isOurs(found ?? undefined)) &&
      !data.prs.some((p) => p.number === prNumber) &&
      !(
        found &&
        (hasEveryPull(project) || data.tasks.some((t) => linksTask(found, t)))
      )
    ) {
      // The task that links it can be in the part that is missing.
      const unread = data.errors[tasksIn(project.tasks).errors];
      return planning.planned && unread
        ? error(502, unread)
        : error(404, "Pull request unavailable in this project.");
    }
    pr = found ?? undefined;
    // Without a task, nobody of the project asked for this code. A use that pushes has its
    // own refusal below.
    const { edits, pushes } = profileOf(profile);
    if (pr && edits && !pushes && pr.isCrossRepository !== false)
      return error(
        409,
        "Only a review can start on a pull request from a fork.",
      );
  }
  if (branch && !isOurs(pr))
    return error(stale, "The pull request of this task is no longer open.");
  if (findings && pr && pr.headRefOid !== revision)
    return error(409, newCommit);
  if (
    prNumber &&
    !blocked &&
    (!pr || pr.number !== prNumber || (revision && pr.headRefOid !== revision))
  )
    return error(
      stale,
      "Refresh the project and check the pull request revision.",
    );
  if (
    ((profile === "review-fixer" && !local) || findings) &&
    (!revision || !pr || !canFixFeedback(pr))
  )
    return error(
      409,
      "Feedback fixes require a current head branch in this repository.",
    );
  if (profile === "docs-updater" && (!revision || !pr || !canFixFeedback(pr)))
    return error(
      409,
      "An update of the documentation requires a current head branch in this repository.",
    );
  if (finishes && !local && (!revision || !pr || !canFixFeedback(pr)))
    return error(
      409,
      "The work can only go on in a current head branch of this repository.",
    );
  if (conflicts && (!revision || !pr || !canFixFeedback(pr) || !pr.baseRefName))
    return error(
      409,
      "A fix of conflicts requires a current head branch in this repository.",
    );
  if (pr && refusesFork(profile, pr)) return error(409, forkRefused);
  // A child that Ducky could not read would be missing from the prompt.
  const partial = data.errors[tasksIn(project.tasks).errors];
  if (
    (planning.check || planning.planned) &&
    taskId &&
    request.includeRelated !== false &&
    partial
  )
    return error(
      502,
      "Ducky cannot read every related task, so it cannot plan with their IDs. " +
        partial,
    );
  const checked = findings
    ? await checkFindings(services, project.repository, prNumber!, revision!)
    : undefined;
  if (checked && "error" in checked)
    return error(checked.status, checked.error);
  // The robot comments that the message names.
  let sent = checked && toSend(checked.found);
  const open = sent?.map((t) => t.id);
  // A review that the owner starts writes where the others of its task did.
  const here =
    !planning.workflow && pr && canPost(profile)
      ? reviewedHere(pr.url, {
          workflows: {
            saved: [],
            runs: workflows
              .runs()
              .filter((r) => r.next.local)
              .map((r) => showRun(r)),
          },
        })
      : undefined;
  if (here && (comments || !planning.fillReview))
    return error(
      409,
      `The review of this task is in Ducky, so this one cannot write on ${codeName(project.repository)}. Refresh the page and start it again.`,
    );
  // Without a commit there is no change to compare, so its findings would have no place.
  if (here && !here.local?.commit)
    return error(
      409,
      "The author of this work did not commit it for the review yet. Wait until its reviewers start, then start this one again.",
    );
  const expected = launchPrompt(
    // The prompt says itself that this worktree has a design.
    inDesign ? { ...request, worktreeId: undefined } : request,
    {
      ...data,
      health: broken && [broken],
      lessons: applied && { list: [applied.value], weekly: [] },
      findings: open && [{ url: pr!.url, open, requestId }],
      prs: pr ? [pr] : [],
      agents: [],
      issues: [],
      projects: [project],
      ...(here && { workflows: { saved: [], runs: [here] } }),
    },
  );
  if (planning.workflow) {
    // Only Ducky filled in the approved prompt. An update can word it in another way.
    if (findings && open!.join() !== planning.sending?.join())
      return error(502, changed);
  } else if (
    expected !== prompt &&
    !planning.asApproved &&
    // Approved before a builder with a design had its skill.
    !(planning.approvedSteps && withoutSkill(expected) === prompt)
  )
    return error(
      409,
      findings
        ? changed
        : repair
          ? "The failed checks changed. Refresh the page and check the prompt again."
          : applied
            ? "The rules changed. Refresh the page and check the prompt again."
            : "The prompt would now be different. Refresh the task and review it.",
    );
  // The owner cannot shorten it any more when the builder starts.
  const excess = expected.length - longest;
  if (planning.check && request.design?.kind === "without" && excess > 0)
    return error(
      400,
      `The direction is ${excess} characters too long for the prompt of the builder, which gets it if there is no design. Shorten it, then try again.`,
    );
  if (comments) {
    let problem = "";
    const current = await services
      .readCommenter(project.repository)
      .catch((error: unknown) => {
        problem = explain(codeName(project.repository), error);
      });
    if (!current)
      return error(502, unreadCommenter(project.repository) + " " + problem);
    if (
      current.account !== comments.account ||
      current.audience !== comments.audience
    )
      return error(
        409,
        `Your ${codeName(project.repository)} account or the visibility of the repository changed. Check who can read the comments, then launch again.`,
      );
  }
  const orchestrator = services.orchestrators.find(
    (o) => o.id === request.orchestrator,
  );
  const ref = sourceRef(source, request.orchestrator);
  if (!orchestrator || !ref)
    return error(409, unknownProject(request.orchestrator, catalog));
  let account: string | undefined;
  if (!existingAgentId) {
    const chosen = await chooseAccount(
      orchestrator,
      projects,
      project.sourceId,
      request,
      planning.planned,
    );
    if (typeof chosen !== "string") return chosen;
    account = chosen;
  }
  const problem = await validateModel(orchestrator, request, account);
  if (problem) return problem;
  if (planning.check) return { status: 200, body: { title } };
  const shared =
    worktreeId ??
    catalog.agents.find((a) => a.id === existingAgentId)?.workspace.id;
  // The project once more, because the answer about it can change while the start waits.
  // A workflow then waits, unless the owner removed the project.
  const findAgain = (current: Catalog) => {
    if (!planning.workflow) return findLinked(projects, current, projectId);
    const { orchestrator } = request;
    const access = accessTo(projects, current, projectId, orchestrator);
    return access.kind === "ready"
      ? access.project
      : error(access.kind === "gone" ? 404 : 502, access.reason);
  };
  // Reads the pull request again, because it can change while the start waits.
  const checkPull = async () => {
    if (!solving && !conflicts && !findings) return;
    let unread = "";
    const now = await services
      .readOpenPR(project.repository, prNumber!)
      .catch((error: unknown) => {
        unread = explain(codeName(project.repository), error);
      });
    const problem = unread
      ? "Ducky could not check the pull request. " + unread
      : now?.headRefOid !== revision || now?.baseRefName !== pr!.baseRefName
        ? "The pull request changed."
        : conflicts && now?.conflicts === false
          ? `${codeName(project.repository)} reports no conflict any more.`
          : conflicts &&
            solving &&
            !now?.conflicts &&
            `${codeName(project.repository)} has not decided if it has conflicts.`;
    if (problem)
      throw new NotStarted(
        `Nothing was ${findings ? "sent" : "started"}. ${problem} ${solving ? "Ducky checks it again." : "Refresh the project and check the pull request."}`,
        !!unread || solving,
      );
    if (!findings) return;
    const checked = await checkFindings(
      services,
      project.repository,
      prNumber!,
      revision!,
      open,
    );
    if ("error" in checked)
      throw new NotStarted(checked.error, checked.status === 502);
    sent = toSend(checked.found);
  };
  // Before a pull request, only Git and the tools say if somebody else works there.
  const checkBranch = async (current: Catalog) => {
    const { branch } = local!;
    if (current.errors.length)
      throw new NotStarted(
        uncheckedTools(current, ", where an agent may work on this branch"),
        true,
      );
    const agents = await describeAgents(current, project.sourceId);
    if (
      agents.some(
        (a) => a.branch === branch && ["running", "waiting"].includes(a.status),
      )
    )
      throw new NotStarted(
        "Another agent works on the branch of this task.",
        true,
      );
    const trees = await services.git.worktrees(project.sourceId);
    const tree = trees.get(local!.place ?? "");
    if (tree?.branch !== branch || tree.head !== revision)
      throw new NotStarted("The branch of this task changed.", true);
  };
  // Only the author gets the findings, and only once. A workflow sends it the conflicts
  // in the same way.
  const toAuthor = findings || (solving && !!existingAgentId && !checks);
  const given = findings ? "findings" : conflicts ? "conflicts" : "work";
  // `listing` is what the tools answered just before. The answer is for the next check,
  // because each listing runs several commands.
  const checkAuthor = async (listing?: Catalog) => {
    if (!toAuthor && !planning.workflow) return listing;
    const current = listing ?? (await directory());
    // An answer that hides the project can hide its agents too.
    const now = findAgain(current);
    if ("status" in now)
      throw new NotStarted(now.body.error, now.status === 502);
    if (local) {
      if (fixesHere) await checkBranch(current);
      return current;
    }
    if (!toAuthor && !solving && profile !== "review-fixer") return current;
    const problem = sendProblem(pr!, {
      agents: current.agents,
      assignments: projects
        .allAssignments()
        .filter((a) => a.requestId !== requestId),
      projects: projects.list(),
      errors: toolErrors(current),
    });
    if (problem) throw new NotStarted(problem, true);
    // An agent that no launch put on this pull request can push to its branch too. A
    // tool that does not answer can hide one.
    if (solving && current.errors.length)
      throw new NotStarted(
        uncheckedTools(current, ", where an agent may work on this branch"),
        true,
      );
    if (
      solving &&
      (await describeAgents(current, project.sourceId)).some(
        (a) =>
          a.branch === pr!.branch && ["running", "waiting"].includes(a.status),
      )
    )
      throw new NotStarted(
        "Another agent works on the branch of this pull request.",
        true,
      );
    if (!toAuthor) return current;
    const author = await findAuthor(
      services,
      projects,
      project,
      current,
      pr!,
      requestId,
    );
    if ("reason" in author)
      throw new NotStarted(
        `The agent that wrote this pull request cannot take the ${given} now. ${author.reason} Nothing was sent. Try again later, or start a new agent.`,
        !!current.errors.length ||
          [
            authorReasons.unreadable,
            authorReasons.working,
            authorReasons.occupied,
          ].includes(author.reason),
      );
    if (author.id !== existingAgentId)
      throw new NotStarted(
        `Another agent wrote this pull request. Nothing was sent. Refresh the page and check who gets the ${given}.`,
      );
    return current;
  };
  // This request must not make its own agent or worktree look busy.
  const others = () =>
    projects.allAssignments().filter((a) => a.requestId !== requestId);
  // A reviewer of a workflow works in the worktree of the pull request if it can, and the
  // conversation of a task in the one of its author.
  // Who fixes the findings before the pull request can work nowhere else.
  const share =
    !existingAgentId &&
    (!!talk || (!!planning.workflow && (canShare(request) || fixesHere)));
  // The agents that review the same pull request for this workflow. One that ended, or
  // that got a message, can do other work now.
  const mates = () => {
    const launches = projects.allAssignments();
    const ended = workflows.run(planning.workflow!)?.reviews;
    const asked = new Set(launches.map((a) => a.existingAgentId));
    return new Set(
      launches.flatMap(({ agentId, profile, requestId, workflow }) =>
        agentId &&
        workflow === planning.workflow &&
        profileOf(profile).shares &&
        !ended?.[requestId] &&
        !asked.has(agentId)
          ? agentId
          : [],
      ),
    );
  };
  const findPlace = (current: Catalog) =>
    talk
      ? findTalk(
          services.git,
          current,
          project.sourceId,
          talk.place,
          request.orchestrator,
        )
      : local
        ? findLocal(
            services.git,
            current,
            project.sourceId,
            { ...local, commit: revision! },
            request.orchestrator,
            others(),
            projects.publications(),
            fixesHere ? undefined : mates(),
          )
        : pr
          ? findWorktree(
              services.git,
              current,
              project.sourceId,
              pr,
              request.orchestrator,
              others(),
              projects.publications(),
              share ? mates() : undefined,
            )
          : findDesigned(
              services.git,
              current,
              project.sourceId,
              planning.design?.branchOf ?? requestId,
              worktreeId,
              request.orchestrator,
              others(),
              projects.publications(),
              !hasCode(project),
            );
  // `place` is the worktree to share, and `apart` why a reviewer gets a new one instead.
  const begin = async (
    place = worktreeId,
    apart?: string,
    listing?: Catalog,
  ) => {
    // A repeated request may have waited for the first one.
    const previous = replay();
    if (previous) return previous;
    if (conflicts) {
      const current = await directory();
      if (
        isFixing(pr!, {
          agents: current.agents,
          assignments: projects.allAssignments(),
          projects: projects.list(),
          errors: toolErrors(current),
        })
      )
        return error(stale, "An agent is already fixing this pull request.");
    }
    if (broken) {
      const repaired = await whyRepaired(
        ...([services, projects, workflows] as const),
        ...([await directory(), broken] as const),
      );
      if (repaired) return error(409, repaired + " Nothing was started.");
    }
    const current = await checkAuthor(listing);
    const compares = reviewsArchitecture(profile);
    // The approved design can name the one of the screens.
    const design =
      compares || reviewsInterface(profile)
        ? giveDesign(
            services.git,
            { designs, projects },
            project,
            pr ?? { ...local!, isCrossRepository: false },
          )
        : undefined;
    const { file, opinion } = planning.design ?? {};
    // The owner saw the prompt with a design, so nothing else has the one without.
    const seen =
      request.design?.kind === "without"
        ? expected
        : share
          ? fillWorktree(prompt, place ? "shared" : "new")
          : prompt;
    const complete = design
      ? fillApproved(seen, design.how)
      : file === undefined
        ? seen
        : fillOpinion(fillFile(seen, file), opinion ?? "");
    // Not every step of a workflow has its task.
    const run = planning.workflow
      ? workflows.run(planning.workflow)
      : undefined;
    // A review from a pull request names no task, but the pull request can link one.
    const linked =
      !taskId && !run?.repair && !run?.lessons && pr
        ? data.tasks.find((t) => linksTask(pr, t))
        : undefined;
    const filled =
      planning.fill?.(complete) ??
      (here && planning.fillReview!(requestId, complete, here.id)) ??
      (request.workflow && (repair || lessons)
        ? planning.fillReport?.(requestId, complete, profile)
        : undefined) ??
      complete;
    const input = {
      ...request,
      prompt: ends
        ? planning.fillEnd!({ id: requestId, projectId, taskId, title }, filled)
        : filled,
      account: account!,
      name: agentName({
        taskId: taskId ?? run?.taskId ?? linked?.id,
        repair: repair ?? run?.repair,
        lessons: lessons ?? run?.lessons,
        title: title || (run?.title ?? linked?.title),
        prNumber,
        // Also one that was deleted after a plan with it was approved.
        bot: bots.list().find((b) => b.id === request.bot?.id),
        profile,
      }),
      workspaceTitle:
        (taskId ? taskLabel(taskId) : prNumber ? "PR #" + prNumber : title) +
        " · " +
        launchName(profile),
    };
    const pass = () => {
      const refusal = planning.gate?.();
      if (refusal) throw new NotStarted(refusal);
    };
    let previousUpdate: string | undefined;
    let agentsBefore: string[] | undefined;
    let start: () => Promise<{
      agentId: string;
      workspaceId?: string;
      account?: string;
    }>;
    if (existingAgentId) {
      const readAgent = async () => {
        const current = await directory();
        const now = findAgain(current);
        if ("status" in now) return now;
        // A message to a conversation writes nothing in the checkout.
        if (
          tells ? silent(current, request.orchestrator) : current.errors.length
        )
          return error(
            planning.planned ? 502 : 409,
            uncheckedTools(current, ", where this checkout may be busy"),
          );
        const target = (
          tells
            ? await readyTalks(current, project.sourceId)
            : blocked?.reply
              ? await askingAgents(current, project.sourceId)
              : await readyAgents(
                  projects,
                  project,
                  current,
                  others(),
                  !!blocked,
                )
        ).find(
          (a) =>
            a.id === existingAgentId &&
            a.workspace?.id === shared &&
            a.orchestrator === request.orchestrator &&
            a.provider === request.provider,
        );
        // A blocked agent can have work that is not committed.
        if (
          replies &&
          !blocked!.reply &&
          target &&
          target.updatedAt !== blocked!.updatedAt
        )
          return error(
            stale,
            "This agent did something since. Nothing was sent.",
          );
        if (
          !target?.cwd ||
          (!blocked &&
            !tells &&
            !(await cleanCheckout(services.git, target.cwd)))
        )
          return error(
            stale,
            "Select an idle project agent with a clean checkout.",
          );
        return target;
      };
      const target = await readAgent();
      if ("status" in target && "body" in target) return target;
      // An agent at rest gets one message at most after each thing that it did. For an answer
      // inside a turn, its tool sees to that itself.
      previousUpdate = blocked?.reply ? undefined : target.updatedAt;
      account = target.account ?? projects.agentAccount(target.id);
      const ready = async () => {
        const now = await readAgent().catch(() => undefined);
        if (
          !now ||
          "body" in now ||
          (!blocked?.reply && now.updatedAt !== target.updatedAt)
        )
          throw new NotStarted(
            "This agent or its checkout changed while the message waited. Ducky sent nothing.",
            solving ||
              replies ||
              tells ||
              !!local ||
              !now ||
              ("body" in now && now.status === 502),
          );
        await checkAuthor();
        await checkPull();
        pass();
        record.findings = sent;
        restartClock();
      };
      const sendIt = async () => {
        if (!blocked?.reply)
          return orchestrator.send({ ...target, account }, input.prompt, ready);
        await ready();
        await orchestrator.reply!(
          ...([target.id, blocked.reply.id, blocked.reply.answers] as const),
        );
        return { account };
      };
      start = async () => ({
        ...(await sendIt()),
        agentId: target.id,
        workspaceId: target.workspace?.id,
      });
    } else if (place) {
      const find = async (listing?: Catalog) => {
        const found = await findPlace(listing ?? (await directory()));
        if ("reason" in found) throw new NotShared(found.reason);
        if (found.id !== place)
          throw new NotShared("The branch is in another worktree now.");
        // Last, because not every tool calls `ready` before it starts the agent.
        const refusal = await planning.design?.refuse?.();
        if (refusal) throw new NotStarted(refusal);
        return found;
      };
      const { handle, agents } = await find(current);
      agentsBefore = agents;
      const ready = async () => {
        const current = await checkAuthor();
        record.agentsBefore = (await find(current)).agents;
        await checkPull();
        pass();
        restartClock();
      };
      start = async () => ({
        ...(await orchestrator.launchIn(handle, input, ready)),
        workspaceId: place,
      });
    } else {
      const base = await defaultBranch(services.git, source.project.id);
      if (!base) return error(409, noDefaultBranch(hasCode(project)));
      start = () =>
        orchestrator.launch(
          ref,
          base,
          launchBranch(planning.design?.branchOf ?? requestId),
          input,
          async () => {
            await checkAuthor();
            await checkPull();
            pass();
            restartClock();
          },
        );
    }
    // Its images must not look like work to keep. Without this rule, the test still works.
    if (testsProduct(profile))
      await hideFolder(services.git, project.sourceId, screenshotFolder).catch(
        () => {},
      );
    await checkPull();
    if (!projects.enabled().has(project.sourceId))
      return error(404, notInDucky);
    pass();
    const record: Assignment = {
      requestId,
      projectId,
      taskId,
      botId: request.bot?.id,
      profile,
      orchestrator: request.orchestrator,
      provider: request.provider,
      model: request.model,
      reasoning: request.reasoning,
      prNumber,
      revision,
      repair,
      lessons,
      existingAgentId,
      worktreeId: place,
      apart,
      branchOf: planning.design?.branchOf,
      previousUpdate,
      agentsBefore,
      createdAt: new Date().toISOString(),
      askedAt: planning.askedAt,
      status: "uncertain",
      planned: planning.workflow ? undefined : planning.planned,
      workflow: planning.workflow,
      baseRevision: planning.baseRevision,
      // Only this review says on the page that it compared the change with it.
      approved: compares ? design?.approved : undefined,
      findings: sent,
      account,
      instructions: instructionsOf(request),
      readyAt: planning.readyAt ?? planning.askedAt,
      marked: comments && prompt.includes(markerOf(requestId)),
    };
    // The wait does not count in the time that a tool has to list the agent.
    const restartClock = () => {
      record.createdAt = new Date().toISOString();
      projects.confirm(record);
    };
    if (!projects.reserve(record, digest))
      return replay() ?? error(409, "Refresh the launch history.");
    if (!existingAgentId)
      expectName(orchestrator, projects, requestId, input.name);
    const reopen = applied?.keep();
    const forget = request.workflow
      ? workflows.add({
          ...{ id: requestId, projectId, taskId, repair, lessons, title },
          botId: request.bot?.id,
          createdAt: record.createdAt,
          next: request.workflow,
          talks: request.workflow.final && true,
          undesigned: request.undesigned,
          rules: rulesOf(
            request.workflow.review ?? [],
            planning.rules ?? workflows.rules(),
            project.sourceId,
            planning.always,
          ),
          state: { kind: "waiting", step: "code" },
        })
      : planning.design?.keep?.();
    try {
      const { account: used, ...launched } = await start();
      const confirmed: Assignment = {
        ...record,
        ...launched,
        status: "started",
      };
      projects.confirm(confirmed);
      projects.rememberAccount(launched.agentId, used);
      const { agentId } = launched;
      if (!existingAgentId)
        await nameAgent(orchestrator, projects, {
          ...{ requestId, agentId, name: input.name },
        });
      return ok(confirmed, used !== account || undefined);
    } catch (problem) {
      if (problem instanceof NotStarted) {
        projects.release(requestId);
        forget?.();
        reopen?.();
        throw problem;
      }
      return ok(record);
    }
  };
  const review = async () => {
    const current = await directory();
    const found = await findPlace(current);
    // Its branch can be in no second worktree.
    const elsewhere = (reason: string, listing?: Catalog) => {
      if (!fixesHere) return begin(undefined, reason, listing);
      throw new NotStarted(
        `Nothing was started. ${reason}`,
        !!current.errors.length ||
          [worktreeReasons.occupied, worktreeReasons.unreadable].includes(
            reason,
          ),
      );
    };
    if ("reason" in found) return elsewhere(found.reason, current);
    return alone(found.id, () => begin(found.id)).catch((problem) => {
      if (problem instanceof NotShared) return elsewhere(problem.reason);
      throw problem;
    });
  };
  const turn = () =>
    share ? review() : shared ? alone(shared, () => begin()) : begin();
  // Two projects can share a repository, so the pull request has its own turn.
  return (
    solving || conflicts || findings
      ? alone(`${project.repository.toLowerCase()}#${prNumber}`, turn)
      : repair
        ? alone("repair " + project.repository.toLowerCase(), turn)
        : turn()
  ).catch((problem) => {
    if (problem instanceof NotStarted)
      return error(
        planning.planned && problem.temporary ? 502 : 409,
        problem.message,
      );
    throw problem;
  });
}
