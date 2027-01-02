// What a start of an agent is made of, and what it has before the owner changes anything. The
// form of the page and the command use the same functions, so both send the same request.
import { chiefOf } from "./blocked.ts";
import { botsOf } from "./bots.ts";
import { designJob } from "./designs.ts";
import { repairUses } from "./health.ts";
import { accountFor, launchPrompt, longestPrompt } from "./launch.ts";
import { applyUses } from "./lessons.ts";
import { reviewedHere, reviewPlaceOf } from "./local.ts";
import { accountOn, computerOf, idOf, type ComputerId } from "./places.ts";
import { canPlan } from "./plans.ts";
import { alwaysReviews, ruleOf } from "./rules.ts";
import { type AccountChoices } from "./schema/accounts.ts";
import { type Bot, type BotSettings } from "./schema/bots.ts";
import { type Commenter } from "./schema/comments.ts";
import { type DesignRequest } from "./schema/designs.ts";
import { hasUse, kindFor, kindsWith, type KindId } from "./schema/kinds.ts";
import { type ApprovedLaunch, type LaunchRequest } from "./schema/launch.ts";
import { onPull, type ReviewPlace } from "./schema/local.ts";
import { type Condition, type PlanRequest } from "./schema/plans.ts";
import { canPost, profileOf, type ProfileId } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { refineFrom, splitUses, type SplitRequest } from "./schema/splits.ts";
import { type Task } from "./schema/tasks.ts";
import { orchestratorNames, type ToolRef } from "./schema/tools.ts";
import { runsOnOf } from "./state/computers.ts";
import { promptsOf } from "./start-prompts.ts";
import { hasCode } from "./tasks.ts";
import { toolName } from "./tool-names.ts";
import { mostUseful, usesHere, withoutDesign } from "./uses.ts";
import {
  botsAt,
  designerAt,
  designRequest,
  onlyWithDesign,
  useAt,
  workflowOf,
} from "./workflows-bots.ts";
import { approverOf, mergesItself } from "./workflows-deciders.ts";
import { canFollow, followedBy, stepsAfter } from "./workflows-steps.ts";

// The tool, account, model and reasoning of an agent. The defaults of a browser name no
// account.
export type Setup = Omit<BotSettings, "account"> & { account?: string };

// What the form is about, before the owner chooses a bot.
export type Opened = {
  // Absent for a run outside a project.
  project?: DuckyProject;
  // The number of its pull request, and the pull request once Ducky found it.
  number?: number;
  pr?: PR;
  // An agent that exists gets the work.
  reuse?: boolean;
  // What the button that opened the form asks for, if it says it.
  wanted?: ProfileId;
  repairs?: boolean;
  applies?: boolean;
};

// From a task of a project, the switch starts a design, before the work chosen here.
export const isSwitched = ({ number, project, reuse }: Opened) =>
  !!project && !number && !reuse;

// What a bot of a kind can do here.
export function usesFor(kind: KindId, opened: Opened): readonly ProfileId[] {
  const { applies, number, pr, project, repairs, wanted } = opened;
  if (repairs) return repairUses.filter((use) => hasUse(kind, use));
  if (applies) return applyUses.filter((use) => hasUse(kind, use));
  if (wanted) return hasUse(kind, wanted) ? [wanted] : [];
  const place = !project ? "outside" : number ? "pull" : "task";
  const uses = usesHere(kind, place, pr);
  return isSwitched(opened) ? withoutDesign(uses) : uses;
}

// The bots that can do something here. The owner chooses between several.
export const offeredBots = (
  { bots }: Pick<Snapshot, "bots">,
  sourceId: string | undefined,
  opened: Opened,
) => botsOf(bots, sourceId).filter((b) => usesFor(b.kind, opened).length);

// Who can write the design of a task, and who does it unless the owner chooses.
export function designersOf(
  data: Pick<Snapshot, "bots" | "workflows">,
  sourceId?: string,
) {
  const designers = botsOf(data.bots, sourceId).filter((b) =>
    hasUse(b.kind, designJob),
  );
  const workflow = workflowOf(data.workflows?.saved, sourceId ?? "");
  // The one of the workflow. With it, each task starts with a design.
  const usual = designerAt(workflow, data.bots);
  const approver = sourceId ? approverOf(sourceId, data).by : "you";
  return {
    ...{ designers, usual },
    first: usual ?? (designers.length === 1 ? designers[0] : undefined),
    // Who approves it, unless the owner does.
    lead:
      sourceId && approver === "lead"
        ? chiefOf(data.bots, sourceId, workflow.final)
        : undefined,
    // The Chief of Staff approves it when the owner did not answer.
    later: approver === "later",
  };
}

export const withoutUsual = "You started this task without a design.";

// Whether two agents read a big task before anybody writes code. On its own for a task with
// many criteria, until the owner decides for this task.
export function refineOf(
  data: Pick<Snapshot, "bots" | "workflows">,
  {
    chosen,
    later,
    offered,
    profile,
    sourceId,
    task,
  }: {
    sourceId?: string;
    // What the agent of the form does.
    profile?: ProfileId;
    // Whether this form starts a new agent on a task.
    offered: boolean;
    later: boolean;
    // As its service has it now, or as the owner writes it.
    task?: Pick<Task, "criteria" | "openSubtasks">;
    chosen?: boolean;
  },
) {
  const count = task?.criteria?.length ?? 0;
  const off = data.workflows?.refining?.some((s) => s.sourceId === sourceId);
  const shown =
    offered &&
    !task?.openSubtasks &&
    !!profile &&
    profileOf(profile).edits &&
    canPlan(profile);
  const on = shown && !later && (chosen ?? (count >= refineFrom && !off));
  const bots = botsOf(data.bots, sourceId);
  const missing = splitUses.filter(
    (use) => !bots.some((b) => b.kind === kindFor(use)),
  );
  return {
    ...{ shown, on, count, missing },
    // Who reads the task first.
    name: bots.find((b) => b.kind === kindFor(splitUses[0]))?.name,
    reason:
      on && missing.length ? "Create the bots of the split first." : undefined,
  };
}

// The account of an agent, from what `/api/accounts` answered. `bots` is the one of this Mac
// that its bot has, when the agent goes to another computer.
export function accountThere(
  answer: AccountChoices | undefined,
  {
    bots,
    chosen,
    computer,
  }: { bots?: string; chosen?: string; computer?: ComputerId },
) {
  if (!answer) return;
  const { accounts, preferred, there } = answer;
  // Never another one that is there.
  if (bots && !chosen) return accounts.find((a) => a.id === there?.account);
  // Ducky takes no account of another computer by itself, also when it is the only one.
  const asks = computer && !chosen && !preferred;
  return asks ? undefined : accountFor(answer, chosen);
}

// The one that the request names: the account of the bot, whose place Ducky finds there, unless
// the owner chose one there.
export const accountSent = (
  account: string | undefined,
  {
    bots,
    chosen,
    computer,
  }: { bots?: string; chosen?: string; computer?: ComputerId },
) =>
  bots && !(chosen && account) ? bots : account && accountOn(computer, account);

// Why no account of this answer can be used.
export function whyNoAccount(
  ref: ToolRef,
  { accounts, preferred, there }: AccountChoices,
  picked?: string,
) {
  const tool = orchestratorNames[ref.orchestrator];
  if (there?.problem) return there.problem;
  const wanted = picked ?? preferred;
  const known = accounts.find((a) => a.id === wanted);
  if (!accounts.length) return `${tool} has no ${toolName(ref)} account.`;
  if (!wanted)
    return accounts.length > 1 || accounts[0].usable
      ? "Choose an account."
      : `The ${toolName(ref)} account is signed out in ${tool}.`;
  return [
    (picked ? "The selected account" : "The default account of this project") +
      (known ? `, ${known.name},` : ""),
    !known
      ? "was removed"
      : known.unread
        ? "could not be checked"
        : "was signed out",
    `in ${tool}. Choose another account.`,
  ].join(" ");
}

// Which account an agent asks for. The one that the owner picked counts, then the one of its bot.
// What the bot has says nothing about another tool or provider.
export function accountAsked(
  setup: Setup,
  {
    bot,
    computer,
    picked,
  }: { bot: Setup; computer?: ComputerId; picked?: string },
) {
  const { account, orchestrator, provider } = bot;
  const isOfBot =
    !!account &&
    orchestrator === setup.orchestrator &&
    provider === setup.provider;
  const isThere = isOfBot && computerOf(account) === computer;
  return {
    computer,
    chosen: picked ?? (isThere ? idOf(account) : undefined),
    // Ducky looks for its place on the other computer.
    bots: isOfBot && computer && !computerOf(account) ? account : undefined,
  };
}

// What the owner can change about who continues the work.
export type TeamChoices = {
  // Whether the workflow of the project continues it at all.
  follow: boolean;
  // The reviewers that the owner put in or left out for this task, by ID.
  chosen: Record<string, boolean>;
  // Those that the owner wants in any case, and those that were turned on by hand.
  always: string[];
  byHand: string[];
  // Whether it has the final check, and whether the owner merges this task.
  checked: boolean;
  byYou: boolean;
  // Where its bots review. The setting decides, until the owner does it here.
  place?: ReviewPlace["in"];
};

export const firstTeam: TeamChoices = {
  ...{ follow: true, chosen: {}, always: [], byHand: [] },
  ...{ checked: true, byYou: false },
};

// What a plan that is changed keeps of the choices of the owner.
export function teamOfPlan(
  planned: Pick<ApprovedLaunch, "workflow">,
  { always, byHand }: { always?: string[]; byHand?: string[] },
  reviewers: Pick<Bot, "id">[],
): TeamChoices {
  const { workflow } = planned;
  return {
    ...{ follow: !!workflow, always: always ?? [], byHand: byHand ?? [] },
    chosen: Object.fromEntries(
      workflow
        ? reviewers.map(({ id }) => [
            id,
            !!workflow.review?.some((r) => r.bot?.id === id),
          ])
        : [],
    ),
    checked: !workflow || !!workflow.final,
    byYou: !!workflow?.final?.byYou,
    place: workflow?.review?.length
      ? workflow.local
        ? "ducky"
        : onPull
      : undefined,
  };
}

export const reviewersOf = (
  project: DuckyProject | undefined,
  data: Pick<Snapshot, "bots" | "workflows">,
) =>
  project
    ? botsAt("review", followedBy(project, data.workflows?.saved), data.bots)
    : [];

// The random IDs of a start. One that is sent again keeps them, so nothing starts twice.
export type StepIds = {
  ids: Record<"commit" | "fix" | "open", string> & { conflicts: string[] };
  reviewId: (bot: string) => string;
};

// Who continues the work of a launch, if the project has a workflow and the owner wants it for
// this task.
export function teamOf(
  project: DuckyProject | undefined,
  // Absent until the form is filled.
  request: LaunchRequest | undefined,
  {
    choices,
    data,
    designed,
    ids: { ids, reviewId },
    tasks = [],
  }: {
    data: Snapshot;
    // Whether the launch starts with a design.
    designed: boolean;
    choices: TeamChoices;
    ids: StepIds;
    // The work that only Ducky has the text of.
    tasks?: Task[];
  },
) {
  const { bots } = data;
  const { always, byHand, byYou, checked, chosen, follow } = choices;
  const workflow = project && followedBy(project, data.workflows?.saved);
  // Without a code service, the work ends on this Mac, and the bots review it there.
  const stays = !!project && !hasCode(project);
  const reviewers = reviewersOf(project, data);
  // What the reviewers do that the owner did not leave out.
  const uses = reviewers
    .filter(({ id }) => chosen[id] !== false)
    .map((bot) => useAt("review", bot.kind));
  const wanted = reviewers.filter(
    ({ id, kind }) => chosen[id] ?? (designed || !onlyWithDesign(kind, uses)),
  );
  // Those that review only when the change needs them, with their rule.
  const first = alwaysReviews(wanted.map((b) => useAt("review", b.kind)));
  // Or when the Chief of Staff says so, except those that the owner turned on by hand. A plan
  // that is changed shows its whole list as chosen, so only a click counts.
  const sourceId = project?.sourceId ?? "";
  const saved = reviewPlaceOf(data.workflows?.places, sourceId);
  const choosing =
    saved.chooses === "lead" && !!chiefOf(bots, sourceId, workflow?.final);
  const conditional = wanted.flatMap((bot, i) => {
    if (i === first) return [];
    const rule = ruleOf(data.workflows?.rules, sourceId, bot.id);
    const byLead = choosing && !byHand.includes(bot.id);
    return rule || byLead ? { bot, rule, byLead } : [];
  });
  const checker = workflow && botsAt("final", workflow, bots).at(0);
  // Whether Ducky can merge this task by itself.
  const byDucky =
    checked &&
    !!project &&
    !stays &&
    !request?.lessons &&
    mergesItself(project.sourceId, data);
  // Who is there only because of the design.
  const withDesign = !designed
    ? []
    : reviewers.filter(
        ({ id, kind }) =>
          onlyWithDesign(kind, uses) && chosen[id] === undefined,
      );
  const offered =
    !!project && !!workflow?.on && !!request && canFollow(request);
  const on = offered && (stays || follow);
  const place = choices.place ?? saved.in;
  // A repair and the rules of the project get their review on the pull request.
  const placeable =
    on && !stays && wanted.length > 0 && !request.repair && !request.lessons;
  const inDucky = on && (stays || (placeable && place === "ducky"));
  const kept = conditional.flatMap(({ bot: { id } }) =>
    always.includes(id) ? id : [],
  );
  const turnedOn = wanted.flatMap(({ id }) => (byHand.includes(id) ? id : []));
  return {
    // Whether the project has a workflow at all.
    exists: !!workflow?.on,
    // Whether the team can continue this launch, and whether it does.
    ...{ offered, on },
    // The work stays on this Mac, and somebody has to commit it there.
    stays,
    ...{ reviewers, wanted, conditional, always: kept },
    // What a start gets beside its steps.
    beside: {
      always: kept.length ? kept : undefined,
      byHand: turnedOn.length ? turnedOn : undefined,
    },
    // Who does the final check, if the project has one.
    checker,
    byDucky,
    withDesign,
    // Who does not review, because there is no design.
    withoutDesign: designed
      ? []
      : reviewers.filter(
          (bot) => onlyWithDesign(bot.kind, uses) && !wanted.includes(bot),
        ),
    ...{ placeable, place, inDucky },
    // Its reviewers comment on the code service, so Ducky has to know who posts.
    posting: on && !inDucky && wanted.some((bot) => bot.comments),
    // The steps with their prompts, once the default branch and who posts are known.
    after: (base: string, comments?: Commenter) =>
      offered
        ? stepsAfter(request, {
            ...{ workflow, bots, project, base, comments, tasks },
            local: inDucky ? { summary: saved.summary } : undefined,
            ids: {
              ...ids,
              review: Object.fromEntries(
                wanted.map(({ id }) => [id, reviewId(id)]),
              ),
              withDesign: withDesign.map(({ id }) => id),
              final: checked ? { byYou: byDucky && byYou } : undefined,
            },
          })
        : undefined,
  };
}

// What the owner chose for one agent in a project.
export type StartChoices = {
  requestId: string;
  profile: ProfileId;
  // Absent for an agent that works as itself.
  bot?: { id: string; instructions: string };
  // An agent that exists keeps its own account, model and reasoning.
  setup: Setup | Pick<Setup, "orchestrator" | "provider">;
  existingAgentId?: string;
  worktreeId?: string;
  computer?: ComputerId;
  instructions: string;
  includeRelated: boolean;
  // Who posts its review, and who can read it.
  comments?: Commenter;
  // It builds from a design that comes first, or challenges this version of one.
  design?: "first" | { version: string };
  repair?: string;
  lessons?: string;
  cleanup?: true;
};

// The launch of this agent, without its prompt.
export const requestOf = (
  {
    bot,
    cleanup,
    comments,
    computer,
    design,
    existingAgentId,
    includeRelated,
    instructions,
    lessons,
    profile,
    repair,
    requestId,
    setup,
    worktreeId,
  }: StartChoices,
  { pr, project, task }: { project: DuckyProject; task?: Task; pr?: PR },
): LaunchRequest => ({
  ...{ requestId, ...setup, profile, bot },
  ...(computer && { computer }),
  // The design holds what the owner has to say.
  instructions: design === "first" ? "" : instructions,
  ...(design && {
    design:
      design === "first"
        ? { kind: "follow" as const }
        : { kind: "challenge" as const, version: design.version },
  }),
  projectId: project.id,
  taskId: task?.id,
  ...{ repair, lessons, cleanup, existingAgentId, worktreeId, includeRelated },
  ...{ prNumber: pr?.number, revision: pr?.headRefOid, comments },
});

// The exact prompt of a launch. `prs` are those of its task, or of the project.
export const promptFor = (
  launch: LaunchRequest,
  {
    overview,
    project,
    prs,
    view,
  }: {
    // What the project shows, and what Ducky knows of every project.
    view: Snapshot;
    overview: Pick<Snapshot, "workflows">;
    project: DuckyProject;
    prs: PR[];
  },
) =>
  launchPrompt(launch, {
    ...view,
    ...{ projects: [project], prs, workflows: overview.workflows },
  });

// What a start needs beside its first agent.
export type Sending = {
  always?: string[];
  byHand?: string[];
  // Who writes the design that comes first.
  designer?: ApprovedLaunch;
  // Two agents read the task first.
  refine?: boolean;
  // It starts later.
  awaited?: Condition;
  // The plan that it takes the place of.
  replaces?: string;
  // The design that it challenges.
  challenges?: string;
};

type Body<Request, Type> = Extract<Request, { type: Type }>;

// The address of a start, and what it gets.
export type StartCall =
  | { kind: "split"; path: "/api/splits"; request: Body<SplitRequest, "start"> }
  | { kind: "plan"; path: "/api/plans"; request: Body<PlanRequest, "create"> }
  | {
      kind: "design";
      path: "/api/designs";
      request: Body<DesignRequest, "challenge" | "start">;
    }
  | {
      kind: "launch";
      path: "/api/launch";
      request: ApprovedLaunch & Pick<Sending, "always" | "byHand">;
    };

export function callOf(
  build: ApprovedLaunch,
  {
    always,
    awaited,
    byHand,
    challenges,
    designer,
    refine,
    replaces,
  }: Sending = {},
): StartCall {
  const beside = { always, byHand };
  // A split and a plan hold both starts. Now, the first one opens its design.
  const both = { ...build, designer };
  if (refine)
    return {
      ...{ kind: "split", path: "/api/splits" },
      request: { type: "start", launch: both, ...beside },
    };
  if (awaited)
    return {
      ...{ kind: "plan", path: "/api/plans" },
      request: {
        ...{ type: "create", request: both, ...beside },
        ...{ condition: awaited, replaces },
      },
    };
  if (challenges)
    return {
      ...{ kind: "design", path: "/api/designs" },
      request: { type: "challenge", id: challenges, request: build },
    };
  if (designer)
    return {
      ...{ kind: "design", path: "/api/designs" },
      request: { type: "start", request: designer, build, ...beside },
    };
  return {
    ...{ kind: "launch", path: "/api/launch" },
    request: { ...build, ...beside },
  };
}

// Where a start goes, unless the owner says another place.
export function usualComputer(
  data: Pick<Snapshot, "agents" | "checkouts">,
  sourceId: string | undefined,
  // The pull request that it is about.
  pr?: Pick<PR, "branch" | "number">,
) {
  // Its branch is perhaps only there.
  const author =
    pr &&
    data.agents.find((a) => a.prNumber === pr.number && a.branch === pr.branch);
  return author ? computerOf(author.id) : runsOnOf(data, sourceId);
}

// What both sides know before a start.
export type StartFacts = {
  project: DuckyProject;
  // Every project, and what this one shows.
  overview: Snapshot;
  view: Snapshot;
  // The pull request that it is about, and those that its prompt can name.
  pr?: PR;
  prs: PR[];
  // As its service has it now.
  task?: Task;
};

// What the owner said. Everything else is as the form opens.
export type StartAsk = {
  // The ID of a bot.
  bot?: string;
  use?: ProfileId;
  // The ID of who writes a design first. False for none.
  design?: string | false;
  refine?: boolean;
  // It starts later.
  later?: boolean;
  // Reviewers to add and to leave out, by ID.
  with?: string[];
  without?: string[];
  byYou?: boolean;
};

const byId = (bots: Bot[], id?: string) => bots.find((b) => b.id === id);

// What a start has when the owner changes nothing but this. With `reason`, the owner has to
// choose first, in the words of the form.
export function startDefaults(facts: StartFacts, ask: StartAsk = {}) {
  const { overview, pr, project, task } = facts;
  const { sourceId } = project;
  const opened = { project, pr, number: pr?.number };
  const offered = offeredBots(overview, sourceId, opened).filter(
    (b) => !ask.use || usesFor(b.kind, opened).includes(ask.use),
  );
  const bot = ask.bot
    ? byId(offered, ask.bot)
    : offered.length === 1
      ? offered[0]
      : undefined;
  const profile = bot && (ask.use ?? mostUseful(usesFor(bot.kind, opened), pr));
  const who = designersOf(overview, sourceId);
  const canDesign =
    isSwitched(opened) && !!profile && canFollow({ profile, taskId: task?.id });
  const isDesigned = canDesign && ask.design !== false;
  const designer = !isDesigned
    ? undefined
    : ask.design
      ? byId(who.designers, ask.design)
      : who.usual;
  const refine = refineOf(overview, {
    ...{ sourceId, profile, task, chosen: ask.refine, later: !!ask.later },
    offered: isSwitched(opened) && !!task && !!profile && canPlan(profile),
  });
  const added = (ask.with ?? []).map((id) => [id, true] as const);
  const left = (ask.without ?? []).map((id) => [id, false] as const);
  const reviewing = !!profile && canPost(profile);
  const reasons: [applies: unknown, reason: string | undefined][] = [
    [
      !bot,
      offered.length
        ? "Choose a teammate."
        : ask.use
          ? `This needs ${kindsWith([ask.use])}, and this project has none.`
          : "Create a bot first.",
    ],
    [
      typeof ask.design === "string" && !designer,
      canDesign
        ? "This bot writes no design."
        : "This work cannot start with a design.",
    ],
    [
      ask.refine && !refine.on,
      ask.later
        ? "Ducky does not refine a task first with a later start."
        : "Ducky cannot refine this work first.",
    ],
    [refine.reason, refine.reason],
    [
      ask.later && profile && !canPlan(profile),
      `“${profile && profileOf(profile).use}” can push, so it cannot be planned. It only starts when you start it.`,
    ],
  ];
  return {
    ...{ bot, offered, profile, designer },
    undesigned: canDesign && !designer && who.usual ? withoutUsual : undefined,
    refine: refine.on,
    // The bots of its task review in Ducky, so its review goes there too.
    posts:
      reviewing && !!bot.comments && !(pr && reviewedHere(pr.url, overview)),
    team: {
      ...firstTeam,
      chosen: Object.fromEntries([...added, ...left]),
      byHand: added.map(([id]) => id),
      byYou: !!ask.byYou,
    } satisfies TeamChoices,
    reason: reasons.find(([applies]) => applies)?.[1],
  };
}

// The whole start: where it goes, what it sends, and every prompt that the owner can read.
export function buildStart(
  choices: {
    agent: Omit<StartChoices, "design" | "requestId">;
    // Who writes the design that comes first, with what the owner has to say about it.
    design?: {
      bot: Pick<Bot, "format" | "id" | "instructions"> & { settings: Setup };
      direction: string;
    };
    undesigned?: string;
    team: TeamChoices;
    refine?: boolean;
    awaited?: Condition;
  },
  {
    base,
    comments,
    ...facts
  }: StartFacts & {
    // The default branch, and who posts the reviews.
    base?: string;
    comments?: Commenter;
  },
  {
    design: designId,
    launch: requestId,
    ...ids
  }: StepIds & {
    launch: string;
    design: string;
  },
) {
  const { agent, awaited, design, refine, undesigned } = choices;
  const { overview, project, task } = facts;
  const request = requestOf(
    { ...agent, requestId, design: design && "first" },
    facts,
  );
  const team = teamOf(project, request, {
    ...{ data: overview, designed: !!design, choices: choices.team, ids },
    tasks: task && [task],
  });
  // A reviewer that cannot post never starts in silence.
  const isReady = !team.on || (!!base && (!team.posting || !!comments));
  const workflow = team.on ? team.after(base ?? "", comments) : undefined;
  const designing =
    design && designRequest(request, design.bot, design.direction, designId);
  const prompt = promptFor(request, facts);
  const designer = designing && {
    ...designing,
    prompt: promptFor(designing, facts),
  };
  return {
    ...{ isReady, request, team },
    call: callOf(
      { ...request, prompt, workflow, undesigned },
      { ...(workflow && team.beside), designer, refine, awaited },
    ),
    prompts: promptsOf(
      ...([prompt, longestPrompt(request), workflow, overview.bots] as const),
      designer?.prompt,
    ),
  };
}
