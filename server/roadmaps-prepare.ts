import { hasCode } from "../shared/tasks.ts";
import { randomUUID } from "node:crypto";
import { botsOf } from "../shared/bots.ts";
import { firstOf, launchPrompt, unreadCommenter } from "../shared/launch.ts";
import { occupiedBy } from "../shared/occupied.ts";
import { hasStarted, inOrder, stepUse } from "../shared/roadmaps.ts";
import { rulesOf } from "../shared/rules.ts";
import { takingSplits } from "../shared/splits.ts";
import { taskIds } from "../shared/links.ts";
import {
  approvedLaunch,
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import {
  roadmap as schema,
  type Proposal,
  type ProposedStep,
  type Roadmap,
  type Step,
} from "../shared/schema/roadmaps.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { providerOf } from "../shared/tool-names.ts";
import { pausedReason } from "../shared/services.ts";
import { tasksOf } from "../services/index.ts";
import { botsAt, designerAt, designRequest } from "../shared/workflows-bots.ts";
import {
  canFollow,
  stepsAfter,
  followedBy,
} from "../shared/workflows-steps.ts";
import { type Agents } from "./agents.ts";
import { waitingDesigns } from "./decisions.ts";
import { type DesignEngine } from "./designs.ts";
import { readyAgents } from "./launch-agents.ts";
import { findLinked, seenBy } from "./linked.ts";
import { uncheckedTools } from "./messages.ts";
import {
  defaultBranch,
  type Catalog,
  noDefaultBranch,
  branchOf,
} from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { readOthers } from "./others.ts";
import { createBetween } from "./roadmaps-between.ts";
import { changedBy, readRunning } from "./roadmaps-files.ts";
import {
  apart,
  digest,
  isFixed,
  keepsOldUse,
  misshaped,
  notEarlyIn,
  wantedOf,
} from "./roadmaps-shape.ts";
import { errorIn } from "./route.ts";
import { type Services } from "./services.ts";
import { NotThere, Withheld } from "./sources/roles.ts";
import { inBatches } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { computerOf } from "../shared/places.ts";
import { rootAt, runsOn } from "./located.ts";

// A source that does not answer. It says nothing about the plan.
export class Unread extends Error {}

// How often a proposal is compared with its tasks and its teammates while it waits.
// Opening its prompts and approving it always compare.
const checkedEvery = 5 * 60_000;

const taskChanged = "Its task changed.";

// What is the same for every launch of a project: who continues the work, and how.
export async function readTeam(
  services: Services,
  { bots, projects, workflows }: Stores,
  project: DuckyProject,
) {
  const base = await defaultBranch(
    services.git,
    rootAt(projects, project),
  ).catch(() => {
    throw new Unread("Ducky cannot check Git.");
  });
  if (!base) throw new Refusal(409, noDefaultBranch(hasCode(project)));
  const workflow = followedBy(project, workflows.list());
  const reviewers = workflow.on ? botsAt("review", workflow, bots.list()) : [];
  const place = workflows.placeOf(project.sourceId);
  const inDucky = !hasCode(project) || place.in === "ducky";
  const comments =
    !inDucky && reviewers.some((b) => b.comments)
      ? await services.readCommenter(project.repository).catch(() => {
          throw new Unread(unreadCommenter(project.repository));
        })
      : undefined;
  return {
    ...{ project, workflow, reviewers, comments, bots: bots.list() },
    designer: designerAt(workflow, bots.list()),
    local: inDucky ? { summary: place.summary } : undefined,
    base: branchOf(base),
    ...{
      rules: workflows.rules(),
      corrects: place.corrects ?? ("all" as const),
      chooses: place.chooses ?? ("all" as const),
    },
  };
}

export type Team = Awaited<ReturnType<typeof readTeam>>;

// `tasks` have the text of those that only Ducky has.
export const promptFor = (
  request: LaunchRequest,
  project: DuckyProject,
  tasks: Task[] = [],
) =>
  launchPrompt(request, {
    ...{ agents: [], errors: {}, prs: [], tasks },
    projects: [project],
  });

// The launch that the owner approves. It keeps its IDs, so the same plan stays the same.
export function launchFor(
  work: Omit<LaunchRequest, "requestId">,
  {
    base,
    bots,
    comments,
    designer: designs,
    local,
    project,
    reviewers,
    workflow,
  }: Team,
  {
    final = {},
    known,
    tasks = [],
    update,
    withDesign,
    without,
  }: {
    // Whether it has the final check, and whether the owner merges it anyway.
    final?: Parameters<typeof stepsAfter>[1]["ids"]["final"] | false;
    known?: Pick<ApprovedLaunch, "requestId"> &
      Partial<Pick<ApprovedLaunch, "designer" | "workflow">>;
    // The text of its task, when only Ducky has it.
    tasks?: Task[];
    // Whether it can start from code that is not merged yet.
    update?: boolean;
    withDesign?: string[];
    // Why it needs no design.
    without?: string;
  },
): ApprovedLaunch {
  const request: LaunchRequest = {
    ...work,
    requestId: known?.requestId ?? randomUUID(),
  };
  const first = canFollow(request) ? designs : undefined;
  const designer =
    first && !without
      ? designRequest(
          ...([request, first, request.instructions] as const),
          known?.designer?.requestId ?? randomUUID(),
        )
      : undefined;
  // The design holds the direction of the lead then.
  const build: LaunchRequest = designer
    ? { ...request, instructions: "", design: { kind: "follow" } }
    : request;
  const { open, review, fix, conflicts } = known?.workflow ?? {};
  return approvedLaunch.parse({
    ...build,
    prompt: promptFor(build, project, tasks),
    designer: designer && {
      ...designer,
      prompt: promptFor(designer, project, tasks),
    },
    undesigned: first && without,
    workflow:
      workflow.on && canFollow(build)
        ? stepsAfter(build, {
            ...{ workflow, bots, project, base, comments, tasks },
            partOf: tasks.find((t) => t.id === build.taskId)?.parentId,
            local,
            ids: {
              commit: known?.workflow?.local?.requestId ?? randomUUID(),
              open: open?.requestId ?? randomUUID(),
              review: Object.fromEntries(
                reviewers.map(({ id }) => [
                  id,
                  review?.find((r) => r.bot?.id === id)?.requestId ??
                    randomUUID(),
                ]),
              ),
              fix: fix?.requestId ?? randomUUID(),
              conflicts:
                conflicts?.requestIds ??
                [1, 2, 3].map(() => randomUUID() as string),
              ...{ final: final || undefined, update, withDesign },
            },
          })
        : undefined,
  });
}

// When its reviewers are needed. By their bots, because another try gets new IDs.
export function rulesFor(
  { workflow }: ApprovedLaunch,
  { project: { sourceId }, rules }: Pick<Team, "project" | "rules">,
) {
  const reviewers = workflow?.review ?? [];
  const found = rulesOf(reviewers, rules, sourceId);
  return (
    found &&
    reviewers.flatMap(({ bot, requestId }) =>
      found[requestId]
        ? [{ sourceId, botId: bot!.id, ...found[requestId] }]
        : [],
    )
  );
}

// One reviewer alone always reviews.
export const choosesFor = (
  { workflow }: ApprovedLaunch,
  { chooses }: Pick<Team, "chooses">,
) => ((workflow?.review?.length ?? 0) > 1 ? chooses : ("all" as const));

// Only where it is not this Mac, because the page compares a launch with all its fields.
export const onComputer = (computer?: LaunchRequest["computer"]) =>
  computer ? { computer } : {};

// Checks each step of a plan, and prepares its launch.
export function createPreparing(
  services: Services,
  stores: Stores,
  linkedAgents: Agents["linkedAgents"],
  start: DesignEngine["start"],
) {
  const { bots, plans, projects, roadmaps, splits, workflows } = stores;

  const between = createBetween(stores);
  const { awaited, losesOf, othersOf } = between;

  const checkedAt = new Map<string, number>();

  // Everything that the launch form also checks. A failed read is no answer.
  async function check(
    value: ApprovedLaunch,
    catalog: Catalog,
    // Its bot was compared already.
    approvedBot?: boolean,
  ) {
    const answer = await start(value, catalog, { check: true, approvedBot });
    const error = errorIn(answer);
    if (answer.status === 502) throw new Unread(error);
    return error;
  }

  async function readTask(taskId: string, project: DuckyProject) {
    try {
      const task = await services.readTaskDetail(
        taskId,
        project.repository,
        project.tasks,
      );
      return {
        task,
        problem: task.completed ? "Its task is already done." : undefined,
      };
    } catch (error) {
      if (error instanceof NotThere) return { problem: error.task };
      if (
        error instanceof Withheld ||
        (error instanceof Refusal && error.status !== 502)
      )
        return { problem: error.message };
      throw new Unread(`Ducky cannot check ${tasksOf(taskId).name}.`);
    }
  }

  // What is the same for every step of a plan.
  async function readGround(
    project: DuckyProject,
    catalog: Catalog,
    // The tasks of the steps that can still start.
    tasks: string[],
  ) {
    const paused = pausedReason(project, "code", "tasks");
    if (paused) throw new Unread(paused);
    const seen = seenBy(project, catalog);
    if (seen.errors.length) throw new Unread(uncheckedTools(seen));
    const team = await readTeam(services, stores, project);
    // The same facts as just before the start, or a step could stop for what the owner
    // did not see here.
    const others = await readOthers(
      ...[services, linkedAgents(catalog), catalog, project, tasks],
    );
    if ("unread" in others) throw new Unread(others.unread);
    return {
      ...{ ...team, catalog, seen: others },
      assignments: projects.allAssignments(),
    };
  }

  type Ground = Awaited<ReturnType<typeof readGround>>;

  // Why its task cannot get one more agent. `own` are the launches of this plan.
  function takenBy(
    taskId: string,
    { assignments, seen }: Ground,
    own: Set<string>,
  ) {
    // The card of its plan asks about a start that was not confirmed.
    const unconfirmed = assignments
      .filter((a) => a.status !== "started")
      .map((a) => a.requestId);
    const occupied = occupiedBy(taskId, {
      ...{ ...seen, assignments, runs: workflows.runs() },
      own: new Set([...own, ...unconfirmed]),
      ...{ bots: bots.list(), projects: projects.list() },
      publications: projects.publications(),
      designs: waitingDesigns(stores),
      splits: takingSplits(splits.list()),
    });
    if (occupied) return occupied;
    if (plans.list().some((p) => p.request.taskId === taskId))
      return "An agent is already planned for this task.";
    // Its agent can work without a trace. The owner looks, then removes the old plan.
    if (
      roadmaps
        .list()
        .some(
          (r) =>
            !r.dismissed &&
            r.steps.some(
              (s) =>
                s.taskId === taskId &&
                s.state.kind === "unconfirmed" &&
                !own.has(s.launch.requestId),
            ),
        )
    )
      return "Ducky does not know if an earlier step started an agent on this task.";
  }

  // Why the finished work of these steps is needed, and not only their code.
  function whyMerged(
    task: Task | undefined,
    below: Pick<Step, "key" | "taskId">[],
  ) {
    if (!task || !below.length) return;
    const { name } = tasksOf(task.id);
    if (!task.relations) throw new Unread(`Ducky cannot check ${name}.`);
    const { blockedBy, blocking } = task.relations;
    const linked = [...blockedBy.tasks, ...blocking.tasks];
    const blocked = below.find((b) => linked.some((t) => t.id === b.taskId));
    if (blocked)
      return `Its task and the one of “${blocked.key}” block each other in ${name}, so it needs the finished result. Wait for the merge instead.`;
    if (blockedBy.unchecked || blocking.unchecked)
      return `Ducky cannot read every task that blocks this one or waits for it in ${name}. Wait for the merge instead.`;
  }

  async function prepareStep(
    wanted: ProposedStep,
    ground: Ground,
    own: Set<string>,
    // Every step that it can wait for.
    keys: Pick<Step, "key" | "taskId">[],
    known?: Step,
  ): Promise<Step> {
    const { catalog, project } = ground;
    const { key, taskId, botId, direction, reason, after } = wanted;
    const { afterPlans = [], files } = wanted;
    const { task, problem: taskProblem } = await readTask(taskId, project);
    // Of the steps whose code it waits for, also in the plan that this one changes and in
    // the others.
    const below = [
      ...after.flatMap(({ step, until }) =>
        until === "code" ? (keys.find((k) => k.key === step) ?? []) : [],
      ),
      ...afterPlans.flatMap((w) =>
        w.until === "code" ? (awaited(project.id, w).step ?? []) : [],
      ),
    ];
    // One that is not in the plan yet goes where the project runs, as this one.
    const before = below.find((b) => "launch" in b) as Step | undefined;
    const bot = botsOf(bots.list(), project.sourceId).find(
      (b) => b.id === botId,
    );
    const old = !!bot && keepsOldUse(bot, wanted, known);
    const use = old ? wanted.use : bot && stepUse(bot.kind, wanted.use);
    const launch =
      bot && use
        ? launchFor(
            {
              ...{ projectId: project.id, taskId, profile: use },
              // The computer of the step whose code it starts from. Without one, it goes
              // where the project runs.
              ...onComputer(
                before
                  ? before.launch.computer
                  : runsOn(projects, project).computer,
              ),
              ...bot.settings,
              bot: { id: bot.id, instructions: bot.instructions },
              ...{ includeRelated: false, instructions: direction },
            },
            ground,
            {
              known: known?.launch,
              update: [...after, ...afterPlans].some((a) => a.until === "code"),
              without: wanted.without,
            },
          )
        : known?.launch;
    // Nothing can be made for a teammate that nobody knows. `propose` says it.
    if (!launch) throw new Refusal(409, "This teammate is not in the project.");
    const problem =
      taskProblem ??
      (!bot
        ? "Its teammate is not in this project any more."
        : !use
          ? `What ${bot.name} does cannot be planned.`
          : undefined) ??
      (launch.designer && bot && ground.designer
        ? apart(ground.designer, bot)
        : undefined) ??
      // First whether the task is of this project, so that nothing says what else is.
      (await check(launch, catalog, old)) ??
      takenBy(taskId, ground, own) ??
      whyMerged(task, below);
    const step: Step = {
      ...{ key, taskId, botId, direction, reason, after, launch, problem },
      // An empty list is no list, or the version would change.
      afterPlans: afterPlans.length ? afterPlans : undefined,
      files,
      // Kept for when the project has an Architect again.
      without: wanted.without,
      title: task?.title ?? known?.title ?? taskId,
      url: task?.url ?? known?.url ?? "",
      digest: task?.digest ?? known?.digest,
      rules: rulesFor(launch, ground),
      corrects: ground.corrects,
      chooses: choosesFor(launch, ground),
      changes: [],
      state: { kind: "waiting" },
      since: new Date().toISOString(),
    };
    if (known) {
      const found = [
        ...known.changes,
        ...changesBetween(known, step, bot?.name),
      ];
      // What the owner changed is not news for the owner. Its task still is.
      const edited =
        known.botId !== botId ||
        // A teammate that got another kind can do something else by itself.
        (wanted.use !== undefined && wanted.use !== known.launch.profile) ||
        known.direction !== direction ||
        known.without !== step.without;
      step.changes = [
        ...new Set(found.filter((c) => !edited || c === taskChanged)),
      ];
    }
    return step;
  }

  function changesBetween(before: Step, now: Step, teammate = "The teammate") {
    const agentOf = ({ launch }: Step) => {
      const { bot, profile, orchestrator, provider, model } = launch;
      const { account, reasoning } = launch;
      return digest([
        ...[bot, profile, orchestrator, provider, model],
        ...[account, reasoning],
      ]);
    };
    const teammateChanged = agentOf(before) !== agentOf(now);
    const [had, has] = [before, now].map((s) => s.launch.designer);
    const designChanged = digest(had) !== digest(has);
    const nextChanged =
      !designChanged &&
      digest(before.launch.workflow) !== digest(now.launch.workflow);
    return [
      (before.title !== now.title || before.digest !== now.digest) &&
        taskChanged,
      teammateChanged && `${teammate} changed.`,
      designChanged &&
        (had && has
          ? "Who designs it changed."
          : has
            ? "It starts with a design now."
            : "It starts without a design now."),
      !teammateChanged &&
        nextChanged &&
        "The steps that follow it changed. They come from the workflow of the project.",
      digest(before.rules) !== digest(now.rules) &&
        "The conditions of its reviewers changed.",
      // One from before the choice has none, and nothing changed for it.
      before.corrects &&
        before.corrects !== now.corrects &&
        "What is corrected after the review changed.",
      before.chooses &&
        before.chooses !== now.chooses &&
        "Who chooses its reviewers changed.",
      !teammateChanged &&
        !designChanged &&
        !nextChanged &&
        before.launch.prompt !== now.launch.prompt &&
        "Its prompt changed.",
    ].filter((change) => typeof change === "string");
  }

  async function prepareMessage(
    { agentId, text, reason }: NonNullable<Proposal["message"]>,
    { assignments, catalog, project, seen: { rows } }: Ground,
    // The tasks of the steps that did not start.
    tasks: string[],
    known?: Roadmap["message"],
  ): Promise<NonNullable<Roadmap["message"]>> {
    const row = rows.find((a) => a.id === agentId);
    const tool = row ? providerOf(row) : undefined;
    const ready = await readyAgents(projects, project, catalog, assignments);
    const request: LaunchRequest | undefined =
      !row || !tool
        ? undefined
        : {
            requestId: known?.launch.requestId ?? randomUUID(),
            ...{ projectId: project.id, taskId: row.taskId, profile: "custom" },
            ...{ orchestrator: row.orchestrator, provider: tool },
            ...{ existingAgentId: agentId, includeRelated: false },
            computer: computerOf(agentId),
            instructions: text,
          };
    const launch = request
      ? approvedLaunch.parse({
          ...request,
          prompt: promptFor(request, project),
        })
      : known?.launch;
    if (!launch) throw new Refusal(409, "This agent is not in the project.");
    return {
      ...{ agentId, text, reason, launch },
      title: row?.title ?? known?.title ?? agentId,
      problem: !row?.taskId
        ? "This agent has no task in this project."
        : !ready.some((a) => a.id === agentId)
          ? "This agent is not at rest, or cannot get a message now."
          : taskIds(row, { assignments }).some((id) => tasks.includes(id))
            ? "Its agent has the task of a step, which cannot start while that agent works."
            : await check(launch, catalog),
      state: { kind: "waiting" },
    };
  }

  const versionOf = (value: Roadmap, fixed: Step[]) => {
    const { message, steps } = value;
    const loses = losesOf(value, [...fixed, ...steps]);
    return digest([
      steps.map(
        ({
          since: _,
          changes: __,
          state: ___,
          stateAt: ____,
          changedBy: _____,
          ...step
        }) => step,
      ),
      message && [message.launch, message.problem],
      fixed.map((s) => s.launch.requestId),
      // Only when there are some, or a proposal from before this would change.
      ...(loses.length ? [loses.map((s) => s.launchId)] : []),
    ]);
  };

  // `all` is for a caller that already read the plans.
  const revisedBy = ({ projectId, state }: Roadmap, all?: Roadmap[]) =>
    state.kind === "proposed" && state.revises
      ? (all ?? roadmaps.list(projectId)).find(
          (r) => r.id === state.revises && !r.dismissed,
        )
      : undefined;

  // Also a step that the owner tried again, unless the owner then stopped the plan.
  const fixedIn = (value?: Roadmap) =>
    (value?.steps ?? []).filter(
      (s) =>
        isFixed(s, stores) ||
        (value?.state.kind === "running" &&
          s.state.kind === "waiting" &&
          s.again),
    );

  // The proposal as it would start now. `wanted` is what the owner or the lead asks for.
  async function prepare(
    value: Roadmap,
    catalog: Catalog,
    wanted: { steps: ProposedStep[]; message?: Proposal["message"] } = {
      ...value,
      steps: value.steps.map((s) => wantedOf(s)),
    },
  ): Promise<Roadmap> {
    const project = findLinked(projects, catalog, value.projectId);
    if ("status" in project) {
      if (project.status === 502) throw new Unread(project.body.error);
      throw new Refusal(project.status, project.body.error);
    }
    const ground = await readGround(
      ...[project, catalog],
      wanted.steps.map((s) => s.taskId),
    );
    const fixed = fixedIn(revisedBy(value));
    const own = new Set(
      fixed
        .flatMap((s) => [s.launch, firstOf(s.launch)])
        .map((l) => l.requestId),
    );
    // One of them can have started since.
    const left = wanted.steps.filter(
      (s) => !fixed.some((f) => f.key === s.key),
    );
    const steps = new Map<string, Step>();
    await inBatches(left, async (step) => {
      steps.set(
        step.key,
        await prepareStep(
          ...([step, ground, own] as const),
          [...fixed, ...left],
          value.steps.find((s) => s.key === step.key),
        ),
      );
    });
    const waiting = [
      ...fixed.filter((s) => s.state.kind === "waiting"),
      ...othersOf(value).plans.flatMap((r) =>
        r.steps.filter((s) => !hasStarted(s.state) && s.state.kind !== "left"),
      ),
    ];
    const tasks = [...left, ...waiting].map((s) => s.taskId);
    const message =
      wanted.message &&
      (await prepareMessage(wanted.message, ground, tasks, value.message));
    const { unread, work } = left.some((s) => s.files)
      ? await readRunning(
          ...([services, stores, project, ground.seen] as const),
          ground.assignments,
          [...left, ...fixed].map((s) => s.taskId),
        )
      : { unread: false, work: [] };
    // What started since the proposal can make it impossible, and so can another plan.
    // Nothing below waits.
    const wrong = misshaped(
      ...([left, fixed, bots.list()] as const),
      ...([notEarlyIn(project, stores), othersOf(value)] as const),
    );
    const problemOf = (key: string) =>
      wrong.find((p) => (p.step ?? left.at(-1)?.key) === key)?.problem;
    const next: Roadmap = schema.parse({
      ...value,
      steps: inOrder(left.map((s) => steps.get(s.key)!)).map((s) => ({
        ...s,
        problem: s.problem ?? problemOf(s.key),
        changedBy: changedBy(s.files, work),
      })),
      filesUnread: unread || undefined,
      message,
    });
    return { ...next, version: versionOf(next, fixed) };
  }

  // The files that running work changed are no part of the version.
  const saysMore = (...values: [Roadmap, Roadmap]) => {
    const [before, now] = values.map(({ filesUnread, steps }) =>
      digest([filesUnread, steps.map((s) => s.changedBy)]),
    );
    return before !== now;
  };

  // Compares a proposal with what is true now, and keeps the new version.
  async function renew(value: Roadmap, catalog: Catalog) {
    // Also when it fails, so that a source that is down is not asked at each check.
    checkedAt.set(value.id, Date.now());
    const next = await prepare(value, catalog);
    // Without a wait since the last read, and never over another decision.
    const now = roadmaps.get(value.id);
    if (now?.version === value.version && now.state.kind === "proposed") {
      // All of it started from the plan that it changes.
      if (!next.steps.length && !next.message) roadmaps.remove(value.id);
      else if (next.version !== value.version || saysMore(value, next))
        roadmaps.save(next);
    }
    return next;
  }

  const isDue = (id: string) =>
    Date.now() - (checkedAt.get(id) ?? 0) >= checkedEvery;
  return {
    ...{ between, checkedAt, fixedIn, isDue },
    ...{ prepare, renew, revisedBy, versionOf },
  };
}

export type Preparing = ReturnType<typeof createPreparing>;
