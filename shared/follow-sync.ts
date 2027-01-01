// Gives one project what it follows. Every change of a team goes through `sync`.
import { botsOf, deletedBot, formatExcess, namesake } from "./bots.ts";
import { withFirst, withoutFirst } from "./blocked.ts";
import { reviewPlaceOf } from "./local.ts";
import { limitsOf } from "./limits.ts";
import { jobLimit, type Bot } from "./schema/bots.ts";
import { instructionLimit } from "./schema/launch.ts";
import { teamId, type Following, type TeamLink } from "./schema/team.ts";
import {
  placed,
  stable,
  teamAt,
  teamNameOf,
  withWork,
  type Places,
  type Team,
} from "./team.ts";
import { workflowOf } from "./workflows-bots.ts";

// What only the caller knows about the projects.
export type Facts = {
  // Whether this checkout is in Ducky. One that is not is never changed.
  isHere(sourceId: string): boolean;
  nameOf(sourceId: string): string;
  // Absent when nothing says which one it is.
  repositoryOf(sourceId: string): string | undefined;
  // Why this bot of a team cannot use its setup in this project. `held` is the reason that
  // it already has, while the team did not change this setup. `unsure` when a tool did not
  // answer, and then nothing changes.
  unusable(
    sourceId: string,
    bot: Bot,
    held?: string,
  ): { why: string; unsure?: true } | undefined;
};

export type NotPossible = { problem: string; status: 403 | 409 | 502 };

export class Stop extends Error {
  status: NotPossible["status"];
  constructor(problem: string, status: NotPossible["status"] = 409) {
    super(problem);
    this.status = status;
  }
}

export const changedMeanwhile =
  "A team or one of these projects changed since you opened this. Check it again.";

export const linkOf = ({ follows }: Places, sourceId: string) =>
  follows?.find((f) => f.sourceId === sourceId);

// The projects that follow this team, and no other one.
export const followersOf = (
  { follows = [] }: Places,
  team: string,
  { isHere }: Pick<Facts, "isHere">,
) => follows.filter((f) => f.team === team && isHere(f.sourceId));

// The instructions of a bot that follows, in a project that adds some.
export const joined = (instructions: string, more = "") =>
  [instructions, more].filter((text) => text.trim()).join("\n\n");

// The longest instructions of a bot, with what its project adds.
export const longestOf = ({ job }: Pick<Bot, "job">) =>
  job ? jobLimit : instructionLimit.project;

export const followsSkill = ({ name }: Pick<Bot, "name">) =>
  `${name} follows a skill of the project, so a project cannot add instructions to it. Take them away first.`;

export const withLink = (places: Places, link: Following): Places => ({
  ...places,
  follows: [
    ...(places.follows ?? []).filter((f) => f.sourceId !== link.sourceId),
    link,
  ],
});

export const withBot = (places: Places, bot: Bot): Places => {
  const { bots = [] } = places;
  return {
    ...places,
    bots: bots.some((b) => b.id === bot.id)
      ? bots.map((b) => (b.id === bot.id ? bot : b))
      : [...bots, bot],
  };
};

// Without the steps and the rules of the bots that are gone. One that only does not fit its
// step now keeps it, as in a project that does not follow, and has it again if it fits later.
export function settled(places: Places, sourceId: string) {
  const { limits, workflows } = places;
  const own = new Set(botsOf(places.bots, sourceId).map((b) => b.id));
  return withWork(
    places,
    placed(
      {
        workflow: workflowOf(workflows?.saved, sourceId),
        reviewers: limitsOf(limits, sourceId).reviewers,
        rules: (workflows?.rules ?? []).filter((r) => r.sourceId === sourceId),
        place: reviewPlaceOf(workflows?.places, sourceId),
      },
      sourceId,
      (id) => (own.has(id) ? id : undefined),
    ),
  );
}

// The choice of who answers, in a project that has none of its own. See `answering` in
// `schema/blocks.ts`.
const withAnswerer = (places: Places, { sourceId, team }: Following) =>
  team === teamId
    ? withoutFirst(places, sourceId)
    : withFirst(places, sourceId);

// Gives a project what it follows. `before` is what its team was, to tell a bot that the
// owner just deleted from one that an older release lost.
export function sync(
  places: Places,
  link: Following,
  before: Team,
  facts: Facts,
  {
    some,
    strict,
  }: {
    // Only these bots of the team. Absent for all of them.
    some?: string[];
    // A bot that is there gets the new setup or the whole change is refused. It cannot keep
    // the setup of another team.
    strict?: boolean;
  } = {},
): Places {
  const { sourceId, ownWorkflow } = link;
  const team = teamAt(link.team, places);
  let next = withAnswerer(places, link);
  for (const { as, from, id } of link.bots) {
    if (team.bots.some((b) => b.id === from) || as) continue;
    const own = botsOf(next.bots, sourceId).find((b) => b.id === id);
    if (own && before.bots.some((b) => b.id === from))
      next = withBot(next, deletedBot(own));
  }
  const bots = team.bots.map((bot): TeamLink => {
    const linked = link.bots.find((l) => l.from === bot.id);
    const known: TeamLink = linked ?? {
      ...{ from: bot.id, id: crypto.randomUUID() },
    };
    if (known.as || (some && !some.includes(bot.id))) return known;
    const { held, ...rest } = known;
    const own = botsOf(next.bots, sourceId);
    const row = own.find((b) => b.id === known.id);
    const taken = `${facts.nameOf(sourceId)} already has another bot with the name ${bot.name}. Change one of the two names, or leave the bot of ${teamNameOf(places, link.team)} out of this project.`;
    // The other projects can have a new bot, and the owner decides later about this one.
    // At the start, the form lets the owner decide first.
    if (!row && (!linked || held)) {
      const others = own.filter(
        (b) => !link.bots.some((l) => l.id === b.id && !l.as),
      );
      if (namesake(others, { ...bot, id: known.id, sourceId }))
        return { ...rest, held: taken };
    }
    const was = held === taken ? undefined : held;
    const same = stable(row?.settings) === stable(bot.settings);
    const old = before.bots.find((b) => b.id === bot.id);
    const unchanged = stable(old?.settings) === stable(bot.settings);
    const reason = same
      ? undefined
      : facts.unusable(sourceId, bot, unchanged ? was : undefined);
    if (reason?.unsure)
      throw new Stop(`${reason.why} Nothing was changed in any project.`, 502);
    if (reason && row && strict)
      throw new Stop(`${reason.why} Nothing was changed.`);
    // It never had a setup here, so the workflow goes on without it.
    if (reason && !row) return { ...rest, held: reason.why };
    const { was: _, alike: __, ...shape } = bot;
    const instructions = joined(bot.instructions, known.more);
    if (bot.job?.skill && known.more?.trim()) throw new Stop(followsSkill(bot));
    const excess = instructions.length - longestOf(bot);
    if (excess > 0)
      throw new Stop(
        `The instructions of ${bot.name} are ${excess} characters too long together with those that ${facts.nameOf(sourceId)} adds. Shorten one of the two.`,
      );
    next = withBot(next, {
      ...{ ...shape, id: known.id, sourceId, instructions },
      settings: reason ? row!.settings : bot.settings,
    });
    return reason ? { ...rest, held: reason.why } : rest;
  });
  next = withLink(next, { ...link, bots });
  if (!ownWorkflow)
    next = withWork(
      next,
      placed(team, sourceId, (from) => bots.find((l) => l.from === from)?.id),
    );
  next = settled(next, sourceId);
  check(next, sourceId, facts);
  return next;
}

export function checkFormat(
  bot: Bot,
  sourceId: string,
  facts: Facts,
  places: Places,
) {
  const repository = facts.repositoryOf(sourceId);
  const excess = repository ? formatExcess(bot, repository, places) : 0;
  if (excess)
    throw new Stop(
      `The format of the design of ${bot.name} is ${excess} characters too long for ${facts.nameOf(sourceId)}. Shorten it.`,
    );
}

// Why the bots of a project cannot be together.
export function check(places: Places, sourceId: string, facts: Facts) {
  const links = linkOf(places, sourceId)?.bots ?? [];
  for (const bot of botsOf(places.bots, sourceId)) {
    if (!links.some((l) => l.id === bot.id && !l.as)) continue;
    const other = namesake(places.bots!, bot);
    if (other)
      throw new Stop(
        `${facts.nameOf(sourceId)} has two bots with the name ${bot.name}. Change one of the names first.`,
      );
    checkFormat(bot, sourceId, facts, places);
  }
}
