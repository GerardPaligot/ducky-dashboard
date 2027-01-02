// What a start of the command has before the owner changes anything, and the whole of it. It
// decides nothing that the form decides too: both take that from `start-build.ts`.
import { canPlan } from "./plans.ts";
import { type Bot } from "./schema/bots.ts";
import { type Commenter } from "./schema/comments.ts";
import { kindsWith } from "./schema/kinds.ts";
import { type Condition } from "./schema/plans.ts";
import { profileOf, type ProfileId } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type Task } from "./schema/tasks.ts";
import { mostUseful } from "./uses.ts";
import { designRequest } from "./workflows-bots.ts";
import {
  callOf,
  designersOf,
  finalOf,
  firstBot,
  firstSteps,
  firstTeam,
  offeredBots,
  refineOf,
  requestOf,
  reviewGoes,
  teamOf,
  usesFor,
  type Setup,
  type StartChoices,
  type StepIds,
  type TeamChoices,
} from "./start-build.ts";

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
  const bot = ask.bot ? byId(offered, ask.bot) : firstBot(offered);
  const profile = bot && (ask.use ?? mostUseful(usesFor(bot.kind, opened), pr));
  const who = designersOf(overview, sourceId);
  const can = firstSteps(opened, { profile, task });
  const isDesigned = can.design && ask.design !== false;
  const designer = !isDesigned
    ? undefined
    : ask.design
      ? byId(who.designers, ask.design)
      : who.usual;
  const refine = refineOf(overview, {
    ...{ sourceId, profile, task, chosen: ask.refine, later: !!ask.later },
    offered: can.refine,
  });
  const added = (ask.with ?? []).map((id) => [id, true] as const);
  const left = (ask.without ?? []).map((id) => [id, false] as const);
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
      can.design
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
    undesigned: can.design && !designer ? who.undesigned : undefined,
    refine: refine.on,
    posts: reviewGoes(profile, pr, overview) === "pull" && !!bot?.comments,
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
  const { designer, launch, prompts } = finalOf(
    { ...{ request, workflow, undesigned, designing }, designs: !!design },
    facts,
  );
  return {
    ...{ isReady, request, team, prompts },
    call: callOf(launch, {
      ...(workflow && team.beside),
      ...{ designer, refine, awaited },
    }),
  };
}
