// How a project starts to follow a team, or another one.
import { botsOf, deletedBot } from "./bots.ts";
import {
  changedMeanwhile,
  linkOf,
  Stop,
  sync,
  withBot,
  withLink,
  type Facts,
} from "./follow-sync.ts";
import { harnessOf, sameHarness, withHarness } from "./harness.ts";
import { mergingOf } from "./final.ts";
import {
  type Following,
  type FollowStart,
  type TeamRef,
} from "./schema/team.ts";
import { ownerOf, pairs, teamAt, type Places } from "./team.ts";

type Work = NonNullable<Places["workflows"]>;

const withWorkflows = (
  places: Places,
  change: (work: Work) => Partial<Work>,
) =>
  places.workflows
    ? {
        ...places,
        workflows: { ...places.workflows, ...change(places.workflows) },
      }
    : places;

// The owner merges again in this project. The guarded files belong to the repository.
const mergedByYou = (sourceId: string, { merging }: Work) => ({
  merging: merging?.map((m) =>
    m.sourceId === sourceId && m.by !== "you"
      ? { sourceId, by: "you" as const, guarded: m.guarded }
      : m,
  ),
});

// A project whose bots were all deleted can still let Ducky merge. The final check of the
// team would then do it, and nobody chose that. For the blocked agents, it does as its team,
// and who approves its designs starts with the default again.
const withoutChoices = (places: Places, sourceId: string) =>
  withWorkflows(places, (work) => ({
    ...mergedByYou(sourceId, work),
    answering: work.answering?.filter(
      (a) => a.sourceId !== sourceId || a.by === "you",
    ),
    approving: work.approving?.filter((a) => a.sourceId !== sourceId),
  }));

// The next new project of this owner starts with this team.
function withOwner(places: Places, team: TeamRef, repository?: string): Places {
  const owner = ownerOf(repository);
  if (!owner) return places;
  return {
    ...places,
    teams: places.teams?.map(({ owners = [], ...one }) => {
      const others = owners.filter((o) => o !== owner);
      const next = one.id === team ? [...others, owner] : others;
      return next.length ? { ...one, owners: next } : one;
    }),
  };
}

// Without the bots of the earlier team that no new one replaces. A version of the project
// can stay, and then only this project has it.
function withoutEarlier(
  places: Places,
  earlier: Following,
  { bots, stay = [] }: FollowStart,
): Places {
  const taken = bots.flatMap((b) => b.id ?? []);
  const own = earlier.bots.filter((l) => l.as === "own").map((l) => l.id);
  if (stay.some((id) => !own.includes(id) || taken.includes(id)))
    throw new Stop(changedMeanwhile);
  const gone = earlier.bots
    .filter((l) => ![...taken, ...stay].includes(l.id))
    .map((l) => l.id);
  return botsOf(places.bots, earlier.sourceId)
    .filter((b) => gone.includes(b.id))
    .reduce((next, bot) => withBot(next, deletedBot(bot)), places);
}

export function begin(
  start: FollowStart,
  to: TeamRef,
  places: Places,
  facts: Facts,
): Places {
  const { bots, ownWorkflow, sourceId } = start;
  const team = teamAt(to, places);
  const own = botsOf(places.bots, sourceId);
  const taken = bots.flatMap((b) => b.id ?? []);
  if (
    !team.bots.length ||
    bots.length !== team.bots.length ||
    new Set(taken).size !== taken.length ||
    team.bots.some(({ id, kind }) => {
      const line = bots.find((b) => b.from === id);
      return (
        !line ||
        (line.id && !own.some((b) => b.id === line.id && b.kind === kind))
      );
    })
  )
    throw new Stop(changedMeanwhile);
  const earlier = linkOf(places, sourceId);
  const changes = !!earlier && earlier.team !== to;
  // Without an earlier team, no bot of the project comes from one. The same request again
  // finds the project in the new team, so its bots are there.
  if (!earlier && start.stay?.length) throw new Stop(changedMeanwhile);
  const idBefore = (from: string) =>
    earlier?.bots.find((l) => l.from === from)?.id;
  const link: Following = {
    ...{ sourceId, team: to },
    // The same request again gives the same bots.
    bots: bots.map(({ from, id, keep }) => {
      const more = earlier?.bots.find((l) => l.id === id)?.more;
      return {
        ...{ from, id: id ?? idBefore(from) ?? crypto.randomUUID() },
        ...(keep && { as: id ? ("own" as const) : ("left" as const) }),
        ...(more && { more }),
      };
    }),
    ownWorkflow,
  };
  let next = own.length ? places : withoutChoices(places, sourceId);
  if (changes) next = withoutEarlier(next, earlier, start);
  // The team already gives this one. Another one stays, because the project chose it.
  const chosen = places.harnesses?.find((h) => h.place === sourceId);
  if (chosen && sameHarness(chosen.harness, harnessOf(to, places)))
    next = {
      ...next,
      harnesses: withHarness(places.harnesses, sourceId, null),
    };
  next = sync(withLink(next, link), link, team, facts, { strict: changes });
  if (
    changes &&
    mergingOf(next.workflows?.merging, sourceId).by === "lead" &&
    !teamAt(sourceId, next).workflow.final
  )
    next = withWorkflows(next, (work) => mergedByYou(sourceId, work));
  return withOwner(next, to, facts.repositoryOf(sourceId));
}

// The versions of the project that none of these lines replaces.
export function staying(
  sourceId: string,
  lines: FollowStart["bots"],
  places: Places,
) {
  const links = linkOf(places, sourceId)?.bots ?? [];
  return botsOf(places.bots, sourceId)
    .map((b) => b.id)
    .filter(
      (id) =>
        links.some((l) => l.id === id && l.as === "own") &&
        !lines.some((line) => line.id === id),
    );
}

// What the form shows first for a project: each bot of the team takes the place of one of its
// kind. With `keep`, what the project has of its own stays, and what it left out stays out.
export function firstStart(
  sourceId: string,
  team: string,
  places: Places,
  keep = false,
): FollowStart {
  const { bots } = teamAt(team, places);
  const link = linkOf(places, sourceId);
  const own = botsOf(places.bots, sourceId);
  const linked = (as?: "own") => (id: string) =>
    !!link?.bots.some((l) => l.id === id && (!as || l.as === as));
  // The other bots of a project with a team are only there, and stay as they are.
  const found = pairs(bots, link ? own.filter((b) => linked()(b.id)) : own);
  const lines = bots.map(({ id }) => ({ from: id, id: found.get(id) }));
  if (!link || !keep) return { sourceId, bots: lines };
  const isOwn = linked("own");
  // The bots of the earlier team that the project goes without, and the new ones of their kind.
  const without = pairs(
    bots.filter((b) => !found.has(b.id)),
    botsOf(places.bots, link.team).filter((b) =>
      link.bots.some((l) => l.from === b.id && l.as === "left"),
    ),
  );
  const stay = staying(sourceId, lines, places);
  return {
    sourceId,
    bots: lines.map((line) =>
      (line.id ? isOwn(line.id) : without.has(line.from))
        ? { ...line, keep: true }
        : line,
    ),
    ownWorkflow: link.ownWorkflow,
    ...(stay.length && { stay }),
  };
}
