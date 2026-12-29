import { noPlans } from "../shared/chat.ts";
import { hasCode, hasList } from "../shared/tasks.ts";
import { createHash, randomUUID } from "node:crypto";
import { botsOf } from "../shared/bots.ts";
import { designLabel, needsReview } from "../shared/designs.ts";
import { firstOf, launchPrompt, unreadCommenter } from "../shared/launch.ts";
import { occupiedBy } from "../shared/occupied.ts";
import {
  circle,
  hasStarted,
  inOrder,
  isOver,
  needsOwner,
  stepUse,
  stepUses,
  withoutLeft,
  withoutStep,
} from "../shared/roadmaps.ts";
import { rulesOf } from "../shared/rules.ts";
import { taskIds } from "../shared/links.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Design } from "../shared/schema/designs.ts";
import {
  approvedLaunch,
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { hasUse, kindFor, kindOf } from "../shared/schema/kinds.ts";
import { profileOf, type ProfileId } from "../shared/schema/profiles.ts";
import {
  roadmap as schema,
  shownRoadmap,
  stepLimit,
  type Proposal,
  type ProposedStep,
  type Roadmap,
  type RoadmapPrompts,
  type RoadmapRequest,
  type ShownRoadmap,
  type Step,
  type StepState,
  type Until,
} from "../shared/schema/roadmaps.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { orchestratorNames, provider } from "../shared/schema/tools.ts";
import { pausedReason } from "../shared/services.ts";
import { codeOf, tasksOf } from "../services/index.ts";
import {
  botsAt,
  canFollow,
  designerAt,
  designRequest,
  stepNames,
  finalAnswer,
  stepsAfter,
  twoTools,
  followedBy,
} from "../shared/workflows.ts";
import { endOf } from "./completions.ts";
import { type Agents } from "./agents.ts";
import { decisionOn, waitingDesigns } from "./decisions.ts";
import { type DesignEngine } from "./designs.ts";
import { readyAgents } from "./launch.ts";
import { accessTo, findLinked, seenBy } from "./linked.ts";
import { unanswered, uncheckedTools } from "./messages.ts";
import {
  defaultBranch,
  type Catalog,
  type Directory,
  noDefaultBranch,
  branchOf,
} from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { readOthers } from "./others.ts";
import { errorIn, ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { NotThere, Withheld } from "./sources/roles.ts";
import { inBatches } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { type createWorkflows } from "./workflows.ts";
import { alone } from "./worktrees.ts";

// A source that does not answer. It says nothing about the plan.
class Unread extends Error {}

export type Problem = { step?: string; problem: string };

// How often a proposal is compared with its tasks and its teammates while it waits.
// Opening its prompts and approving it always compare.
const checkedEvery = 5 * 60_000;

const digest = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(value ?? null))
    .digest("hex");

const changed =
  "The plan changed since this page showed it. Read it again, then decide.";

const stepChanged = "This step changed. Check it again.";

const taskChanged = "Its task changed.";

// A step that a new version of the plan cannot change, because an agent has it or can
// have it.
const isFixed = (
  { launch, state }: Step,
  { projects }: Pick<Stores, "projects">,
) =>
  !["waiting", "stopped"].includes(state.kind) ||
  !!projects.assignment(firstOf(launch).requestId);

const stepIdsOf = ({ designer, requestId, workflow }: ApprovedLaunch) => [
  requestId,
  ...(designer ? [designer.requestId] : []),
  ...[workflow?.open, workflow?.fix].flatMap((s) => s?.requestId ?? []),
  ...(workflow?.review ?? []).map((r) => r.requestId),
  ...(workflow?.conflicts?.requestIds ?? []),
];

// The same approved launch, for a second agent. Its prompts name its branch, which has
// its ID.
const withNewIds = (value: ApprovedLaunch): ApprovedLaunch =>
  approvedLaunch.parse(
    JSON.parse(
      stepIdsOf(value).reduce(
        (json, id) => json.replaceAll(id, randomUUID()),
        JSON.stringify(value),
      ),
    ),
  );

// What a step asks for now. The same teammate keeps doing the same.
const wantedOf = (
  { key, taskId, botId, direction, reason, after, launch, without }: Step,
  teammate = botId,
): ProposedStep => ({
  ...{ key, taskId, botId, direction, reason, after, without },
  use: teammate === botId ? launch.profile : undefined,
});

// Whether a step goes on with a use that its teammate had before bots got a kind. No other
// step can get it.
const keepsOldUse = (bot: Bot, { use }: ProposedStep, known?: Step) =>
  !!use &&
  !hasUse(bot.kind, use) &&
  kindFor(use) === bot.kind &&
  known?.botId === bot.id &&
  known.launch.profile === use;

// Why this teammate cannot build what the Architect of the project designs.
const apart = (designer: Bot, bot: Bot) => {
  const userOf = ({ name, settings }: Bot) => ({
    ...{ name, orchestrator: settings.orchestrator },
  });
  const reason = twoTools(userOf(designer), userOf(bot));
  return (
    reason &&
    `${reason} Leave out the design of this step, with a reason, or choose another teammate.`
  );
};

type Waiting = Pick<ProposedStep, "key" | "after">;

// Whether a step comes after another one, also through others.
const comesAfter = (steps: Waiting[], key: string, other: string) => {
  const seen = new Set<string>();
  const walk = (at: string): boolean =>
    (steps.find((s) => s.key === at)?.after ?? []).some(({ step }) => {
      if (step === other) return true;
      if (seen.has(step)) return false;
      seen.add(step);
      return walk(step);
    });
  return walk(key);
};

// The same, when one of the waits in between is for the merge of the other one.
const comesAfterMerge = (steps: Waiting[], key: string, other: string) =>
  steps.some(
    (s) =>
      s.after.some((a) => a.step === other && a.until === "merged") &&
      (s.key === key || comesAfter(steps, key, s.key)),
  );

// What cannot work in a plan, whatever its tasks are. `fixed` are the steps of the running
// plan that stay.
function misshaped(
  steps: ProposedStep[],
  fixed: Pick<
    Step,
    "key" | "after" | "botId" | "launch" | "state" | "taskId"
  >[],
  bots: Bot[],
): Problem[] {
  const count =
    steps.length + fixed.filter(({ state }) => !isOver(state)).length;
  // Alone, because the other checks are slow on a very long list.
  if (count > stepLimit)
    return [
      {
        problem: `A plan has at most ${stepLimit} steps that are not over. This one has ${count}. Remove ${count - stepLimit}.`,
      },
    ];
  const problems: Problem[] = [];
  const add = (step: string | undefined, problem: string) =>
    problems.push({ step, problem });
  const workOf = (key: string) => {
    const known = fixed.find((s) => s.key === key);
    if (known) return profileOf(known.launch.profile);
    const step = steps.find((s) => s.key === key);
    const bot = bots.find((b) => b.id === step?.botId);
    const use = bot && stepUse(bot.kind, step?.use);
    return use && profileOf(use);
  };
  // One that the owner tried again still waits.
  const waiting = [
    ...steps,
    ...fixed.filter((s) => s.state.kind === "waiting"),
  ];
  steps.forEach(({ key, after, taskId }, place) => {
    if (steps.findIndex((s) => s.key === key) !== place)
      add(key, "Two steps have this key.");
    if (fixed.some((s) => s.key === key))
      add(
        key,
        "This step already started, or the owner tried it again, so a new version cannot change it. Leave it out of the new version.",
      );
    for (const { step, until } of after) {
      const work = workOf(step);
      if (step === key) add(key, "It waits for itself.");
      else if (![...steps, ...fixed].some((s) => s.key === step))
        add(key, `It waits for “${step}”, which is not a step of the plan.`);
      else if (until === "merged" && work && !work.edits)
        add(
          key,
          `It waits for the merge of “${step}”, whose teammate writes no code.`,
        );
    }
    for (const other of [
      // The owner left it out, so another one can do its task.
      ...fixed.filter((s) => s.state.kind !== "left"),
      ...steps.slice(0, place),
    ]) {
      if (other.taskId !== taskId || other.key === key) continue;
      if (workOf(key)?.edits && workOf(other.key)?.edits)
        add(key, `“${other.key}” already writes the code of this task.`);
      else if (
        !comesAfter(waiting, key, other.key) &&
        !comesAfter(waiting, other.key, key)
      )
        add(
          key,
          `“${other.key}” is for the same task, so one of the two must wait for the other.`,
        );
      // Some services close a task with its pull request, and no step starts on a closed one.
      else if (tasksOf(taskId).closedByMerge)
        for (const [late, early] of [
          [key, other.key],
          [other.key, key],
        ])
          if (comesAfterMerge(waiting, late, early))
            add(
              late,
              `The merge of “${early}” closes this ${tasksOf(taskId).words.noun}, so this step could not start. Wait for the end of its agent instead.`,
            );
    }
  });
  const loop = circle(waiting);
  if (loop && loop.length > 1)
    add(
      loop.find((key) => steps.some((s) => s.key === key)),
      `These steps wait for each other: ${[...loop, loop[0]].join(" → ")}.`,
    );
  return problems;
}

// The plans that the lead of a project proposes. The owner approves one once. Each of its
// steps is then a planned start with its workflow, so this only follows them.
export function createRoadmaps(
  services: Services,
  stores: Stores,
  linkedAgents: Agents["linkedAgents"],
  {
    returns,
    turnOf,
  }: Pick<ReturnType<typeof createWorkflows>, "returns" | "turnOf">,
  { view: viewDesign, start }: Pick<DesignEngine, "start" | "view">,
  directory: Directory,
) {
  const { bots, completions, designs, plans, projects, roadmaps, workflows } =
    stores;
  const checkedAt = new Map<string, number>();

  const inTurn = <T>(projectId: string, work: () => Promise<T>) =>
    alone("roadmap " + projectId, work);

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
    const base = await defaultBranch(services.git, project.sourceId).catch(
      () => {
        throw new Unread("Ducky cannot check Git.");
      },
    );
    if (!base) throw new Refusal(409, noDefaultBranch(hasCode(project)));
    const workflow = followedBy(project, workflows.list());
    const designer = designerAt(workflow, bots.list());
    const reviewers = workflow.on
      ? botsAt("review", workflow, bots.list())
      : [];
    const place = workflows.placeOf(project.sourceId);
    const inDucky = !hasCode(project) || place.in === "ducky";
    const comments =
      !inDucky && reviewers.some((b) => b.comments)
        ? await services.readCommenter(project.repository).catch(() => {
            throw new Unread(unreadCommenter(project.repository));
          })
        : undefined;
    // The same facts as just before the start, or a step could stop for what the owner
    // did not see here.
    const others = await readOthers(
      ...[services, linkedAgents(catalog), catalog, project, tasks],
    );
    if ("unread" in others) throw new Unread(others.unread);
    return {
      ...{ project, catalog, workflow, reviewers, comments, seen: others },
      designer,
      local: inDucky ? { summary: place.summary } : undefined,
      base: branchOf(base),
      assignments: projects.allAssignments(),
      rules: workflows.rules(),
    };
  }

  type Ground = Awaited<ReturnType<typeof readGround>>;

  const promptFor = (request: LaunchRequest, project: DuckyProject) =>
    launchPrompt(request, {
      ...{ agents: [], errors: {}, issues: [], prs: [], tasks: [] },
      projects: [project],
    });

  // The launch that the owner approves. It keeps its IDs, so the same plan stays the same.
  function launchFor(
    { taskId, direction, without }: ProposedStep,
    bot: Bot,
    profile: ProfileId,
    ground: Ground,
    known?: ApprovedLaunch,
  ): ApprovedLaunch {
    const { base, comments, local, project, reviewers, workflow } = ground;
    const work: LaunchRequest = {
      requestId: known?.requestId ?? randomUUID(),
      ...{ projectId: project.id, taskId, profile },
      ...bot.settings,
      bot: { id: bot.id, instructions: bot.instructions },
      ...{ includeRelated: false, instructions: direction },
    };
    const designs = canFollow(work) ? ground.designer : undefined;
    const designer =
      designs && !without
        ? designRequest(
            ...([work, designs, direction] as const),
            known?.designer?.requestId ?? randomUUID(),
          )
        : undefined;
    // The design holds the direction of the lead then.
    const request: LaunchRequest = designer
      ? { ...work, instructions: "", design: { kind: "follow" } }
      : work;
    const { open, review, fix, conflicts } = known?.workflow ?? {};
    return approvedLaunch.parse({
      ...request,
      prompt: promptFor(request, project),
      designer: designer && {
        ...designer,
        prompt: promptFor(designer, project),
      },
      undesigned: designs && without,
      workflow:
        workflow.on && canFollow(request)
          ? stepsAfter(request, {
              ...{ workflow, bots: bots.list(), project, base, comments },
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
                final: {},
              },
            })
          : undefined,
    });
  }

  // When its reviewers are needed. By their bots, because another try gets new IDs.
  function rulesFor(
    { workflow }: ApprovedLaunch,
    { project: { sourceId }, rules }: Ground,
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
    });
    if (occupied) return occupied;
    if (plans.list().some((p) => p.request.taskId === taskId))
      return "An agent is already planned for this task.";
    // Its agent can work without a trace. The owner looks, then removes the old plan.
    if (
      roadmaps
        .list()
        .some((r) =>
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

  async function prepareStep(
    wanted: ProposedStep,
    ground: Ground,
    own: Set<string>,
    known?: Step,
  ): Promise<Step> {
    const { catalog, project } = ground;
    const { key, taskId, botId, direction, reason, after } = wanted;
    const { task, problem: taskProblem } = await readTask(taskId, project);
    const bot = botsOf(bots.list(), project.sourceId).find(
      (b) => b.id === botId,
    );
    const old = !!bot && keepsOldUse(bot, wanted, known);
    const use = old ? wanted.use : bot && stepUse(bot.kind, wanted.use);
    const launch =
      bot && use
        ? launchFor(wanted, bot, use, ground, known?.launch)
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
      takenBy(taskId, ground, own);
    const step: Step = {
      ...{ key, taskId, botId, direction, reason, after, launch, problem },
      // Kept for when the project has an Architect again.
      without: wanted.without,
      title: task?.title ?? known?.title ?? taskId,
      url: task?.url ?? known?.url ?? "",
      digest: task?.digest ?? known?.digest,
      rules: rulesFor(launch, ground),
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
    const tool = provider.safeParse(row?.provider.split("/")[0]).data;
    const ready = await readyAgents(projects, project, catalog, assignments);
    const request: LaunchRequest | undefined = row &&
      tool && {
        requestId: known?.launch.requestId ?? randomUUID(),
        ...{ projectId: project.id, taskId: row.taskId, profile: "custom" },
        ...{ orchestrator: row.orchestrator, provider: tool },
        ...{ existingAgentId: agentId, includeRelated: false },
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

  const versionOf = ({ message, steps }: Roadmap, fixed: Step[]) =>
    digest([
      steps.map(({ since: _, changes: __, state: ___, ...step }) => step),
      message && [message.launch, message.problem],
      fixed.map((s) => s.launch.requestId),
    ]);

  const revisedBy = ({ projectId, state }: Roadmap) => {
    const { approved } = roadmaps.of(projectId);
    return state.kind === "proposed" && approved?.id === state.revises
      ? approved
      : undefined;
  };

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
          ...[step, ground, own],
          value.steps.find((s) => s.key === step.key),
        ),
      );
    });
    // What started since the proposal can make it impossible.
    const wrong = misshaped(left, fixed, bots.list());
    const problemOf = (key: string) =>
      wrong.find((p) => (p.step ?? left.at(-1)?.key) === key)?.problem;
    const waiting = fixed.filter((s) => s.state.kind === "waiting");
    const tasks = [...left, ...waiting].map((s) => s.taskId);
    const next: Roadmap = schema.parse({
      ...value,
      steps: inOrder(left.map((s) => steps.get(s.key)!)).map((s) => ({
        ...s,
        problem: s.problem ?? problemOf(s.key),
      })),
      message:
        wanted.message &&
        (await prepareMessage(wanted.message, ground, tasks, value.message)),
    });
    return { ...next, version: versionOf(next, fixed) };
  }

  const failed = (error: unknown): Answer => {
    if (error instanceof Unread)
      return refuse(
        502,
        `${error.message || "Ducky could not check the plan."} Try again in a minute.`,
      );
    throw error;
  };

  // Everything wrong with it, so that the lead can solve it at once.
  const refusal = (problems: Problem[]): Answer => ({
    status: 409,
    body: {
      error:
        "This plan cannot work. The owner does not see it. Send another one.",
      problems,
    },
  });

  const propose = (
    { chatId, projectId }: { chatId: string; projectId: string },
    { steps, message }: Proposal,
  ) =>
    inTurn(projectId, async (): Promise<Answer> => {
      const catalog = await directory();
      const project = findLinked(projects, catalog, projectId);
      if ("status" in project) return project;
      if (!hasList(project)) return refuse(409, noPlans);
      const { approved } = roadmaps.of(projectId);
      const running = approved?.state.kind === "running" ? approved : undefined;
      const team = botsOf(bots.list(), project.sourceId);
      const problems = [
        ...misshaped(steps, fixedIn(running), team),
        ...steps.flatMap(({ key, botId, use }): Problem[] => {
          const bot = team.find((b) => b.id === botId);
          return !bot
            ? [{ step: key, problem: "This teammate is not in the project." }]
            : !stepUses(bot.kind).length
              ? [
                  {
                    step: key,
                    problem: `“${kindOf(bot.kind).name}” cannot be planned from a task.`,
                  },
                ]
              : use && !stepUses(bot.kind).includes(use)
                ? [
                    {
                      step: key,
                      problem: `“${profileOf(use).use}” is not one of the uses of ${bot.name}.`,
                    },
                  ]
                : [];
        }),
      ];
      if (problems.length) return refusal(problems);
      const empty: Roadmap = {
        ...{ id: randomUUID(), projectId, version: "", steps: [] },
        createdAt: new Date().toISOString(),
        state: { kind: "proposed", revises: running?.id },
      };
      try {
        const value = await prepare(empty, catalog, { steps, message });
        const found = [
          ...value.steps.flatMap(({ key, problem }): Problem[] =>
            problem ? [{ step: key, problem }] : [],
          ),
          ...(value.message?.problem
            ? [{ problem: `The message: ${value.message.problem}` }]
            : []),
        ];
        if (found.length) return refusal(found);
        if (value.steps.length < steps.length) return refuse(409, changed);
        // The conversation can end while Ducky checks its plan.
        if (!stores.chats.list().some((c) => c.id === chatId))
          return refuse(401, "This conversation is over.");
        roadmaps.propose(value);
        checkedAt.set(value.id, Date.now());
      } catch (error) {
        return failed(error);
      }
      return ok({
        ok: true,
        note: "The owner can now read this plan on the page of the project. Nothing starts before the owner approves it there.",
      });
    });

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
      else if (next.version !== value.version) roadmaps.save(next);
    }
    return next;
  }

  const shownAs = (id: string, version: string) => {
    const value = roadmaps.get(id);
    return value?.state.kind === "proposed" && value.version === version
      ? value
      : undefined;
  };

  async function edit(
    request: Extract<RoadmapRequest, { type: "edit" }>,
  ): Promise<Answer> {
    const { id, version, steps, message } = request;
    const value = shownAs(id, version);
    if (!value) return refuse(409, changed);
    const wanted = steps.flatMap((step): ProposedStep[] => {
      const known = value.steps.find((s) => s.key === step.key);
      return known
        ? // The page always says it, so an absent one asks for the design.
          [
            {
              ...{ ...wantedOf(known, step.botId), ...step },
              without: step.without,
            },
          ]
        : [];
    });
    if (wanted.length < steps.length) return refuse(409, changed);
    const team = bots.list();
    // A page from before an update can ask for what this teammate does not do.
    const lacks = steps.find(({ key, botId, use }) => {
      const bot = team.find((b) => b.id === botId);
      const known = value.steps.find((s) => s.key === key)!;
      return (
        use &&
        bot &&
        !stepUses(bot.kind).includes(use) &&
        !(known.botId === botId && known.launch.profile === use)
      );
    });
    if (lacks) return refuse(409, changed);
    const [problem] = misshaped(wanted, fixedIn(revisedBy(value)), team);
    if (problem) {
      const step = value.steps.find((s) => s.key === problem.step);
      return refuse(
        409,
        step ? `“${step.title}”: ${problem.problem}` : problem.problem,
      );
    }
    const next = await prepare(value, await directory(), {
      steps: wanted,
      message: message ? value.message : undefined,
    });
    if (!shownAs(id, version)) return refuse(409, changed);
    roadmaps.save(next);
    return ok();
  }

  async function approve(id: string, version: string): Promise<Answer> {
    const value = shownAs(id, version);
    if (!value) {
      // The answer to the first click may have been lost.
      const same = roadmaps.get(id);
      return same?.state.kind === "running" && same.version === version
        ? ok()
        : refuse(409, changed);
    }
    const wasRunning = revisedBy(value)?.state.kind === "running";
    const next = await renew(value, await directory());
    if (next.version !== version) return refuse(409, changed);
    const broken = next.steps.find((s) => s.problem);
    if (broken) return refuse(409, `“${broken.title}”: ${broken.problem}`);
    if (next.message?.problem)
      return refuse(409, `The message: ${next.message.problem}`);
    // Nothing below waits, so what starts meanwhile cannot start again.
    if (!shownAs(id, version)) return refuse(409, changed);
    const revised = revisedBy(next);
    if (wasRunning && revised?.state.kind === "stopped")
      return refuse(
        409,
        "The plan that this one changes was stopped meanwhile. Approve again to go on with this one.",
      );
    const kept = fixedIn(revised);
    if (versionOf(next, kept) !== version) return refuse(409, changed);
    const all = [...kept, ...next.steps];
    // What stays can wait for a step that this version drops.
    const dropped = (revised?.steps ?? []).filter(
      (s) => !all.some((o) => o.key === s.key),
    );
    const staying = dropped.reduce(
      (rest, { key }) => withoutStep(rest, key),
      [...kept, ...dropped],
    );
    const { approved } = roadmaps.of(next.projectId);
    if (approved?.state.kind === "running" && !revised)
      return refuse(409, "Another plan of this project runs. Stop it first.");
    const at = new Date().toISOString();
    roadmaps.approve({
      ...next,
      state: { kind: "running", at },
      steps: [
        ...staying,
        ...next.steps.map((s) => ({ ...s, changes: [], since: at })),
      ],
      movedAt: revised?.movedAt,
      // Before it is sent, so that a crash never sends it twice.
      message: next.message
        ? { ...next.message, state: { kind: "unconfirmed" } }
        : revised?.message,
    });
    checkedAt.delete(id);
    return ok();
  }

  async function send(id: string) {
    const message = roadmaps.get(id)?.message;
    if (!message) return;
    // A new version can take over the message meanwhile.
    const holder = () =>
      roadmaps
        .list()
        .find((r) => r.message?.launch.requestId === message.launch.requestId);
    let reason = "Ducky could not send it.";
    try {
      const answer = await start(message.launch, await directory(), {
        askedAt: new Date().toISOString(),
        gate: () =>
          holder()?.state.kind === "running"
            ? undefined
            : "The plan was stopped before Ducky could send it.",
      });
      reason = errorIn(answer) ?? reason;
    } catch (error) {
      if (error instanceof Refusal) reason = error.message;
    }
    const record = projects.assignment(message.launch.requestId);
    const now = holder();
    if (!now?.message) return;
    roadmaps.save({
      ...now,
      message: {
        ...now.message,
        state: !record
          ? { kind: "failed", reason }
          : { kind: record.status === "started" ? "sent" : "unconfirmed" },
      },
    });
  }

  // The owner looked at a step that needs them.
  async function solve(
    type: "retry" | "leave",
    id: string,
    launchId: string,
  ): Promise<Answer> {
    const find = () => {
      const value = roadmaps.get(id);
      const step = value?.steps.find((s) => s.launch.requestId === launchId);
      return value?.state.kind === "running" && step && needsOwner(step.state)
        ? step
        : undefined;
    };
    const step = find();
    if (!step) return refuse(409, stepChanged);
    if (type === "leave") {
      roadmaps.changeStep(id, launchId, { state: { kind: "left" } });
      return ok();
    }
    const again = {
      ...{ state: { kind: "waiting" as const }, again: true as const },
      since: new Date().toISOString(),
    };
    const first = projects.assignment(firstOf(step.launch).requestId);
    const design = projects.assignment(launchId)
      ? undefined
      : designs.ofWork(launchId);
    if (design && !decisionOn(design, projects))
      return refuse(
        409,
        "The design of this step has no approval yet. Decide about it first, or stop it.",
      );
    // Nothing started, so there is nothing to start twice.
    if (step.state.kind === "stopped" && !first) {
      roadmaps.changeStep(id, launchId, again);
      return ok();
    }
    const catalog = await directory();
    const linked = projects
      .list()
      .find((p) => p.id === roadmaps.get(id)?.projectId);
    const { errors, reasons } = linked ? seenBy(linked, catalog) : catalog;
    if (errors.length)
      return refuse(502, uncheckedTools({ ...catalog, errors, reasons }));
    const launched = [launchId, first?.requestId];
    const agentIds = launched.map(
      (id) => id && projects.assignment(id)?.agentId,
    );
    if (
      catalog.agents.some(
        (a) =>
          (agentIds.includes(a.id) ||
            (a.launchId && launched.includes(a.launchId))) &&
          ["running", "waiting"].includes(a.status),
      )
    )
      return refuse(409, "Its agent still works. Stop it first, or wait.");
    const value = roadmaps.get(id)!;
    const late = await catchUp(value, step, catalog);
    if (!late)
      return refuse(
        502,
        "Ducky could not check what became of this step. Try again in a minute.",
      );
    if (!find()) return refuse(409, stepChanged);
    // Its work can have gone on since the last check.
    if (!needsOwner(late.state)) {
      roadmaps.changeStep(id, launchId, late);
      return refuse(409, stepChanged);
    }
    roadmaps.changeStep(id, launchId, {
      ...again,
      launch: withNewIds(step.launch),
      ...{ finished: undefined, pull: undefined },
    });
    return ok();
  }

  // The pull request from the branch of a step. Throws when the code service does not
  // answer.
  async function pullOf(step: Step, repository: string, fresh?: "fresh") {
    const { requestId } = step.launch;
    const known = step.pull ?? workflows.run(requestId)?.pull;
    const read = (item: string | number) =>
      services.readOutcomes(repository, [item], fresh).get(item)!;
    const found = known ? await read(known.number) : [];
    // The agent or the owner can open another one from the same branch.
    if (found.every((p) => p.state === "CLOSED"))
      found.push(
        ...(await read("ducky/" + requestId)).filter(
          (p) => !p.isCrossRepository,
        ),
      );
    return (
      found.find((p) => p.state === "OPEN") ??
      found.find((p) => p.state === "MERGED") ??
      found.toSorted((a, b) => b.number - a.number).at(0)
    );
  }

  // What a step does until its builder starts.
  async function designOf(
    { end, id }: Design,
    catalog: Catalog,
  ): Promise<StepState | undefined> {
    if (end?.kind === "stopped")
      return { kind: "held", reason: "The design of its task was stopped." };
    const shown = await viewDesign(id, catalog).catch(() => undefined);
    if (!shown) return;
    const { decides, note, state } = shown;
    if (needsReview(shown))
      return {
        ...{ kind: "held", told: true },
        reason: designLabel(shown).detail ?? "Its design waits for you.",
      };
    return {
      kind: "working",
      note:
        note ??
        (state.kind === "working"
          ? "Its Architect writes the design."
          : decides === "lead"
            ? "The Chief of Staff reads its design."
            : undefined),
    };
  }

  // What became of a step that started. Undefined while something does not answer, so
  // that nothing is decided from half of the facts.
  async function follow(
    { projectId, steps }: Roadmap,
    step: Step,
    catalog: Catalog,
  ): Promise<Pick<Step, "finished" | "pull" | "state"> | undefined> {
    const { requestId } = step.launch;
    const record = projects.assignment(requestId);
    const held = (reason: string, told?: true): StepState => ({
      ...{ kind: "held", reason, told },
    });
    const known = { finished: step.finished, pull: step.pull };
    const design = record ? undefined : designs.ofWork(requestId);
    // The code comes after its design, so nothing that waits for this step can start.
    if (design) {
      const state = await designOf(design, catalog);
      return state && { ...known, state };
    }
    if (!record)
      return {
        ...known,
        state: held(
          "Ducky has no record of its start any more. Check its agent.",
        ),
      };
    const access = accessTo(projects, catalog, projectId);
    if (access.kind === "gone") return { ...known, state: held(access.reason) };
    if (access.kind !== "ready") return;
    // Its builder ended, but not its code: the design changes first.
    const back = step.finished
      ? undefined
      : await returns.holds(requestId, catalog, turnOf);
    if (back)
      return {
        ...known,
        state:
          "note" in back
            ? { kind: "working", note: back.note }
            : held(back.you, true),
      };
    const run = workflows.run(requestId);
    const turn = await turnOf(record, catalog, step.finished);
    // What its agent said itself. An agent that ended with a question did not finish.
    const ending = endOf(stores, requestId);
    const wasAsked = completions.wasAsked(requestId);
    const ended =
      step.finished ||
      run?.done?.includes("code") ||
      ending?.kind === "finished" ||
      undefined;
    let finished = ended || (!wasAsked && turn.kind === "done") || undefined;
    // Without a code service, the owner merges the branch and the workflow sees it.
    const here = run?.next.local?.stays && (run.local?.done ? "done" : "open");
    const isAwaited = (until: Until) =>
      withoutLeft(steps).some(
        (s) =>
          !hasStarted(s.state) &&
          s.after.some((a) => a.step === step.key && a.until === until),
      );
    const paused = pausedReason(access.project, "code");
    if (paused)
      return {
        ...{ finished, pull: step.pull },
        state:
          step.state.kind === "working" || step.state.kind === "review"
            ? { ...step.state, note: paused }
            : step.state,
      };
    let outcome: Awaited<ReturnType<typeof pullOf>>;
    if (
      !here &&
      (finished || step.pull || run?.pull || turn.kind !== "working")
    )
      try {
        outcome = await pullOf(
          step,
          access.project.repository,
          // An older answer would start the next step one check later.
          isAwaited("merged") ? "fresh" : undefined,
        );
      } catch {
        // The end of its agent is certain, also without the code service.
        const { state } = step;
        return {
          ...{ finished, pull: step.pull },
          state:
            services.limits.held(codeOf(access.project.repository)) &&
            (state.kind === "working" || state.kind === "review")
              ? {
                  ...state,
                  note: unanswered(services, codeOf(access.project.repository)),
                }
              : state,
        };
      }
    // Its pull request is an answer too.
    if (outcome && turn.kind === "done" && ending?.kind !== "needsYou")
      finished = true;
    const pull = outcome
      ? { number: outcome.number, url: outcome.url }
      : step.pull;
    const decide = (): StepState => {
      if (outcome?.state === "MERGED" || here === "done")
        return { kind: "done" };
      if (outcome?.state === "CLOSED")
        return held(`#${outcome.number} was closed without a merge.`);
      if (ending?.kind === "needsYou") return held(ending.reason, true);
      if (ending?.kind === "finished" && !isAwaited("merged"))
        return { kind: "done" };
      if (run && !run.dismissed) {
        const { state } = run;
        if (state.kind === "stopped") return held(state.reason, true);
        if (state.kind === "waiting") {
          const { note, step, you } = state;
          if (you || state.project === "missing")
            return held(note ?? "Its workflow waits for you.", true);
          return {
            kind: step === "code" || step === "open" ? "working" : "review",
            note,
          };
        }
        const answer = finalAnswer(run);
        if (answer?.kind === "asks")
          return held(answer.question ?? answer.reason, true);
        if (here) return { kind: "ready", here: true };
      }
      // The check sent the work back, or its answer did not come yet.
      if (ending?.kind === "open") return { kind: "working" };
      if (turn.kind === "none") return { kind: "working" };
      if (turn.kind === "working") return { kind: "working", note: turn.note };
      if (turn.kind === "lost" && turn.hidden)
        return { kind: "working", note: turn.reason };
      // Its agent ended badly, so its end never comes for the step that waits for it.
      if (outcome && (finished || !isAwaited("finished")))
        return { kind: "ready" };
      if (turn.kind === "lost") return held(turn.reason);
      // The code service can show a new pull request late.
      if (!turn.rested) return { kind: "working" };
      if (turn.kind === "unsure") return held(turn.note);
      if (here && !finished)
        return held(
          "Its workflow was stopped before the end of the work. Read the answer of its agent.",
        );
      if (isAwaited("merged"))
        return held(
          here
            ? "Its workflow was stopped, and another step waits for the merge of its branch. Read the answer of its agent."
            : "Its agent opened no pull request, and another step waits for its merge. Read its answer, then open the pull request.",
        );
      return finished
        ? { kind: "done" }
        : held(
            "Its agent opened no pull request, and did not say that it finished. Read its answer.",
          );
    };
    return {
      // Nothing is left to wait for after its merge, however its agent ended.
      finished:
        finished || outcome?.state === "MERGED" || here === "done" || undefined,
      ...{ pull, state: decide() },
    };
  }

  // What a step that needs the owner is now, just before it starts again.
  async function catchUp(value: Roadmap, step: Step, catalog: Catalog) {
    if (hasStarted(step.state)) return follow(value, step, catalog);
    const project = accessTo(projects, catalog, value.projectId);
    if (project.kind !== "ready") return;
    const { state } = step;
    // Nobody knows if it started. A pull request from its branch says that it did.
    const outcome = await pullOf(step, project.project.repository).catch(
      () => null,
    );
    if (outcome === null) return;
    return outcome ? { state: { kind: "working" as const } } : { state };
  }

  // The start of an agent can end after the owner stopped the plan. Its launch record
  // says that there is one.
  function settle({ id, steps }: Roadmap) {
    for (const { launch, state } of steps) {
      const record = projects.assignment(firstOf(launch).requestId);
      if (!record || !["waiting", "stopped"].includes(state.kind)) continue;
      roadmaps.changeStep(id, launch.requestId, {
        state:
          record.status === "started"
            ? { kind: "working" }
            : {
                kind: "unconfirmed",
                reason: `The start was not confirmed. Check ${orchestratorNames[launch.orchestrator]}.`,
              },
      });
    }
  }

  const isDue = (id: string) =>
    Date.now() - (checkedAt.get(id) ?? 0) >= checkedEvery;

  // A merge is final, and after a stop nothing waits for an agent that ended.
  const canChange = (value: Roadmap, { pull, state }: Step) =>
    hasStarted(state) &&
    !(state.kind === "done" && (pull || value.state.kind === "stopped"));

  // Whether a check of this plan needs the agents that the tools list now.
  function needsAgents(value: Roadmap) {
    if (value.state.kind === "proposed") return isDue(value.id);
    return value.steps.some((s) => {
      const record = projects.assignment(firstOf(s.launch).requestId);
      return (
        canChange(value, s) ||
        // A tool can list its agent late.
        (!!record && record.status !== "started" && !isOver(s.state))
      );
    });
  }

  // Without a catalog, no plan needed one.
  async function advance(id: string, catalog?: Catalog) {
    const known = roadmaps.get(id);
    if (!known) return;
    // Nobody sees a plan without its project, and its steps would keep their places.
    if (
      known.state.kind === "running" &&
      !projects.list().some((p) => p.id === known.projectId)
    )
      roadmaps.save({
        ...known,
        state: { kind: "stopped", at: new Date().toISOString() },
      });
    if (known.state.kind === "stopped") settle(known);
    const value = roadmaps.get(id)!;
    if (value.state.kind === "proposed") {
      if (catalog && isDue(id)) await renew(value, catalog).catch(() => {});
      return;
    }
    if (value.state.kind !== "running" && value.state.kind !== "stopped")
      return;
    // It ran in a release that did not keep when its last step was over.
    if (
      value.state.kind === "running" &&
      !value.movedAt &&
      value.steps.some((s) => isOver(s.state))
    )
      roadmaps.save({ ...value, movedAt: new Date().toISOString() });
    const followed = catalog
      ? value.steps.filter((s) => canChange(value, s))
      : [];
    await Promise.all(
      followed.map(async (step) => {
        const next = await follow(value, step, catalog!).catch(() => undefined);
        const now = roadmaps
          .get(id)
          ?.steps.find((s) => s.launch.requestId === step.launch.requestId);
        if (!next || !now || !hasStarted(now.state)) return;
        const { finished, pull, state } = now;
        if (digest(next) !== digest({ finished, pull, state }))
          roadmaps.changeStep(id, step.launch.requestId, next);
      }),
    );
    const now = roadmaps.get(id);
    if (
      now?.state.kind === "running" &&
      now.steps.every((s) => isOver(s.state))
    )
      roadmaps.save({
        ...now,
        state: { kind: "done", at: new Date().toISOString() },
      });
  }

  function show({ message, steps, ...value }: Roadmap): ShownRoadmap {
    // What each step waits for now, also after the owner left another one out.
    const now = withoutLeft(steps);
    return shownRoadmap.parse({
      ...{ ...value, message },
      steps: inOrder(
        steps.map((s) => now.find((n) => n.key === s.key) ?? s),
      ).map((step) => ({
        ...step,
        use: step.launch.profile,
        // Only where its task would start with a design.
        without: step.launch.undesigned,
        launchId: step.launch.requestId,
        designerId: step.launch.designer?.bot?.id,
      })),
    });
  }

  return {
    propose,
    shown: (visible: Pick<DuckyProject, "id">[]) =>
      roadmaps
        .list()
        .filter((r) => visible.some((p) => p.id === r.projectId))
        .map(show),
    of(projectId: string) {
      const { approved, proposed } = roadmaps.of(projectId);
      return {
        approved: approved && show(approved),
        proposed: proposed && show(proposed),
      };
    },
    async tick(listed: typeof directory) {
      const list = roadmaps
        .list()
        .filter((r) =>
          ["proposed", "running", "stopped"].includes(r.state.kind),
        );
      if (!list.length) return;
      const catalog = list.some(needsAgents) ? await listed() : undefined;
      // Also confirms the launches whose agent a tool lists late.
      if (catalog) await linkedAgents(catalog);
      await Promise.all(
        list.map(({ id, projectId }) =>
          inTurn(projectId, () => advance(id, catalog)),
        ),
      );
    },
    async prompts(id: string): Promise<Answer> {
      const value = roadmaps.get(id);
      if (!value) return refuse(404, "This plan is not there any more.");
      return inTurn(value.projectId, async () => {
        try {
          const now =
            value.state.kind === "proposed"
              ? await renew(value, await directory())
              : value;
          return ok({
            version: now.version,
            steps: now.steps.map(({ key, launch }) => ({
              key,
              prompts: promptsOf(launch, bots.list()),
            })),
            message: now.message?.launch.prompt,
          } satisfies RoadmapPrompts);
        } catch (error) {
          return failed(error);
        }
      });
    },
    async handle(request: RoadmapRequest): Promise<Answer> {
      const { id, type } = request;
      const known = roadmaps.get(id);
      if (!known)
        return type === "dismiss"
          ? ok()
          : refuse(404, "This plan is not there any more.");
      const at = new Date().toISOString();
      const { kind } = known.state;
      // These three wait for nothing, so a slow tool cannot hold a stop back.
      switch (type) {
        case "stop":
          if (kind === "running")
            roadmaps.save({ ...known, state: { kind: "stopped", at } });
          return ok();
        case "refuse": {
          if (!shownAs(id, request.version)) return refuse(409, changed);
          const reason = request.reason || undefined;
          roadmaps.save({ ...known, state: { kind: "refused", at, reason } });
          return ok();
        }
        case "dismiss":
          if (kind === "running" || kind === "proposed")
            return refuse(409, changed);
          roadmaps.remove(id);
          return ok();
      }
      // Whether this click approved it, and not an earlier one.
      let approved = false;
      const answer = await inTurn(known.projectId, async () => {
        try {
          if (type === "edit") return await edit(request);
          if (type !== "approve")
            return await solve(type, id, request.launchId);
          const before = roadmaps.get(id)?.state.kind;
          const answer = await approve(id, request.version);
          approved = before === "proposed" && answer.status === 200;
          return answer;
        } catch (error) {
          return failed(error);
        }
      });
      // Out of its turn, because a tool can make a message wait.
      if (approved && known.message) await send(id);
      return answer;
    },
  };
}

// Every prompt that one step can send, in the order of the work.
function promptsOf(
  { bot, designer, profile, prompt, workflow }: ApprovedLaunch,
  bots: Bot[],
) {
  const nameOf = (id?: string) => bots.find((b) => b.id === id)?.name;
  const { local, open, review = [], fix, final, conflicts } = workflow ?? {};
  const opening = open ? [{ title: stepNames.open, prompt: open.prompt }] : [];
  const titled = (title: string, name?: string) =>
    name ? `${name} · ${title}` : title;
  return [
    ...(designer
      ? [
          {
            title: titled("Design", nameOf(designer.bot?.id)),
            prompt: designer.prompt,
          },
        ]
      : []),
    {
      title: titled(profileOf(profile).use, nameOf(bot?.id) ?? "The agent"),
      prompt,
    },
    ...(local ? [{ title: stepNames.commit, prompt: local.prompt }] : opening),
    ...review.map((r) => ({
      title: titled(profileOf(r.profile).use, nameOf(r.bot?.id)),
      prompt: r.prompt,
    })),
    ...(fix
      ? [
          {
            title: titled(stepNames.fix, nameOf(fix.bot?.id)),
            prompt: fix.prompt,
          },
        ]
      : []),
    ...(local ? opening : []),
    ...(final
      ? [
          {
            title: titled(stepNames.final, nameOf(final.check.bot?.id)),
            prompt: final.check.prompt,
          },
          ...[final.author, final.findings, final.ci].flatMap((step) =>
            step
              ? {
                  title: titled(
                    "Finish what the final check sends back",
                    nameOf(step.bot?.id),
                  ),
                  prompt: step.prompt,
                }
              : [],
          ),
        ]
      : []),
    ...(conflicts
      ? [
          {
            title: titled(stepNames.conflicts, nameOf(conflicts.bot?.id)),
            prompt: conflicts.prompt,
          },
        ]
      : []),
  ];
}

export type RoadmapEngine = ReturnType<typeof createRoadmaps>;
