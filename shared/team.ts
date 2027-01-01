import { codeOf } from "../services/index.ts";
// The teams of the owner: usual bots and their workflow, and how a project becomes one. The
// page, the server and the demo share this. `follow.ts` says what the projects take from it.
import { usualNumber } from "./bot-names.ts";
import { botsOf } from "./bots.ts";
import { limitsOf, withLimit } from "./limits.ts";
import { reviewPlaceOf } from "./local.ts";
import { hereOn } from "./places.ts";
import { alwaysReviews } from "./rules.ts";
import { type Bot } from "./schema/bots.ts";
import { type Commenter } from "./schema/comments.ts";
import { type ReviewPlace } from "./schema/local.ts";
import { type ReviewRule } from "./schema/rules.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type CopyRequest, type NamedTeam } from "./schema/team.ts";
import { author, type Worker, type Workflow } from "./schema/workflows.ts";
import {
  botsAt,
  healerOf,
  titleAt,
  triggersFor,
  useAt,
  usesIn,
  workersAt,
  workflowOf,
} from "./workflows-bots.ts";
import { hasCode } from "./tasks.ts";
import { lessonsIn } from "./team-lessons.ts";

// The bots of a project or of a team, and how they work together.
export type Team = {
  bots: Bot[];
  workflow: Workflow;
  // How many can review one pull request.
  reviewers: number;
  rules: ReviewRule[];
  // Where they review.
  place: ReviewPlace;
};

// Everything that follows a team, or that a team is made of.
export type Places = Pick<
  Snapshot,
  "bots" | "follows" | "harnesses" | "limits" | "teams" | "workflows"
>;

// The name of a team in a sentence. One can be gone since.
export const teamNameOf = ({ teams }: Pick<Places, "teams">, id: string) =>
  teams?.find((t) => t.id === id)?.name ?? "this team";

// Without the bots that were deleted or do not fit their step any more.
export function teamAt(
  sourceId: string,
  { bots, limits, workflows }: Places,
): Team {
  const own = botsOf(bots, sourceId);
  const saved = workflowOf(workflows?.saved, sourceId);
  const reviewers = botsAt("review", saved, own);
  const review = reviewers.map((b) => b.id);
  const uses = usesIn(saved, reviewers);
  const only = (id: "fix" | "conflicts"): Worker | undefined =>
    saved[id] === author ? author : botsAt(id, saved, own)[0]?.id;
  return {
    bots: own,
    workflow: {
      ...{ sourceId, on: saved.on, openPR: saved.openPR },
      review: review.length ? review : undefined,
      ...(uses && { uses }),
      design: botsAt("design", saved, own)[0]?.id,
      fix: only("fix"),
      final: botsAt("final", saved, own)[0]?.id,
      ci: healerOf(saved, own)?.id,
      conflicts: only("conflicts"),
    },
    reviewers: limitsOf(limits, sourceId).reviewers,
    // Also that of a bot that does not review for now, so that it finds its rule again.
    rules: (workflows?.rules ?? []).filter(
      (r) => r.sourceId === sourceId && own.some((b) => b.id === r.botId),
    ),
    place: reviewPlaceOf(workflows?.places, sourceId),
  };
}

// The workflow of `team` with the bots of another place. `idOf` says which one takes the
// place of a bot there. Without one, its steps go on without it.
export function placed(
  { place, reviewers, rules, workflow }: Omit<Team, "bots">,
  sourceId: string,
  idOf: (id: string) => string | undefined,
): Omit<Team, "bots"> {
  const only = (worker?: string) => (worker ? idOf(worker) : undefined);
  const whom = (worker?: Worker) => (worker === author ? author : only(worker));
  const review = workflow.review?.flatMap((id) => idOf(id) ?? []);
  const uses = Object.entries(workflow.uses ?? {}).flatMap(([id, use]) => {
    const own = idOf(id);
    return own ? [[own, use] as const] : [];
  });
  return {
    workflow: {
      ...{ sourceId, on: workflow.on, openPR: workflow.openPR },
      review: review?.length ? review : undefined,
      ...(uses.length && { uses: Object.fromEntries(uses) }),
      design: only(workflow.design),
      fix: whom(workflow.fix),
      final: only(workflow.final),
      ci: only(workflow.ci),
      conflicts: whom(workflow.conflicts),
    },
    reviewers,
    rules: rules.flatMap((rule) => {
      const botId = idOf(rule.botId);
      return botId ? [{ ...rule, sourceId, botId }] : [];
    }),
    place: { ...place, sourceId },
  };
}

// The same places with this workflow, which belongs to one of them.
export function withWork<T extends Places>(
  places: T,
  { place, reviewers, rules, workflow }: Omit<Team, "bots">,
): T {
  const { limits, workflows } = places;
  const { sourceId } = workflow;
  const others = <R extends { sourceId: string }>(list: R[] = []) =>
    list.filter((r) => r.sourceId !== sourceId);
  return {
    ...places,
    limits: withLimit(limits, { type: "reviewers", sourceId, reviewers }),
    workflows: {
      ...(workflows ?? { runs: [] }),
      saved: [...others(workflows?.saved), workflow],
      rules: [...others(workflows?.rules), ...rules],
      places: [...others(workflows?.places), place],
    },
  };
}

// The same text for the same content, whatever the order of its fields.
export const stable = (value: unknown): string =>
  JSON.stringify(value, (_, part) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

// Another one for another content. It finds a mistake, and proves nothing: a page cannot
// wait for a cryptographic one while it draws.
export function fingerprint(value: unknown) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const char of stable(value)) {
    const code = char.codePointAt(0)!;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return [a, b].map((n) => (n >>> 0).toString(36)).join("x");
}

// The bots that can become the team `to`. One that follows gives the instructions of its team,
// without what its project adds. The lessons of a team never go to another one.
export function originals(from: string, to: string, places: Places): Bot[] {
  const { bots, follows } = places;
  const { bots: links = [], team } =
    follows?.find((f) => f.sourceId === from) ?? {};
  return botsOf(bots, from).map((bot) => {
    const link = links.find((l) => l.id === bot.id && !l.as);
    const theirs = botsOf(bots, team).find((b) => b.id === link?.from);
    const instructions =
      link?.more && theirs ? theirs.instructions : bot.instructions;
    return {
      ...bot,
      instructions: team === to ? instructions : lessonsIn(instructions).text,
    };
  });
}

// The bot of the team `to` that each bot of this place replaces, so that the projects that
// follow keep theirs. The one that it comes from, else one of the same kind.
export function replacedBy(
  from: string,
  to: string,
  places: Places,
): Map<string, string> {
  const link = places.follows?.find((f) => f.sourceId === from);
  const links = link?.team === to ? link.bots : [];
  const known = links
    .filter((l) => l.as !== "left")
    .map((l) => [l.from, l.id] as const);
  return new Map(
    [...pairs(teamAt(to, places).bots, originals(from, to, places), known)].map(
      ([theirs, own]) => [own, theirs],
    ),
  );
}

// Which bot of the second list each one of the first list becomes: the one that `known`
// says, else one of the same kind, best with the same name or the same first name.
export function pairs(
  first: Bot[],
  second: Bot[],
  known: (readonly [string, string])[] = [],
): Map<string, string> {
  const found = new Map(
    known.filter(
      ([a, b]) =>
        first.some((bot) => bot.id === a) && second.some((bot) => bot.id === b),
    ),
  );
  const match = (fits: (a: Bot, b: Bot) => boolean) => {
    for (const bot of first) {
      if (found.has(bot.id)) continue;
      const taken = new Set(found.values());
      const other = second.find(
        (b) => b.kind === bot.kind && !taken.has(b.id) && fits(bot, b),
      );
      if (other) found.set(bot.id, other.id);
    }
  };
  match((a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase());
  // One can still have the earlier first name of its kind. A name that was taken moves the
  // numbers, but not their order.
  for (const kind of new Set(first.map((b) => b.kind))) {
    const taken = new Set(found.values());
    const usual = (bots: Bot[], isPaired: (id: string) => boolean) =>
      bots
        .filter((b) => b.kind === kind && usualNumber(b) && !isPaired(b.id))
        .sort((a, b) => usualNumber(a)! - usualNumber(b)!);
    const ours = usual(first, (id) => found.has(id));
    const theirs = usual(second, (id) => taken.has(id));
    if (ours.length === theirs.length)
      ours.forEach((bot, i) => found.set(bot.id, theirs[i].id));
  }
  match((a, b) => !!usualNumber(a) && usualNumber(a) === usualNumber(b));
  match(() => true);
  return found;
}

// What a team becomes with the bots of a project or of another team. It says nothing about
// who merges, which is only in each project.
export function copyOf({ bots, from, to }: CopyRequest, places: Places): Team {
  const team = teamAt(from, places);
  // Without what the update that gave each bot a kind still asks about the original.
  const copies = bots.flatMap(({ from, ...changed }): Bot[] => {
    const original = team.bots.find((b) => b.id === from);
    if (!original) return [];
    const { was: _, alike: __, ...bot } = original;
    return [{ ...bot, ...changed, sourceId: to }];
  });
  const ids = new Map(bots.map((b) => [b.from, b.id]));
  return { bots: copies, ...placed(team, to, (id) => ids.get(id)) };
}

// What the workflow loses without these bots, a sentence for each step.
export function lostSteps(
  { bots, workflow }: Team,
  left: string[],
  // The work stays on this Mac.
  stays = false,
): string[] {
  const nameOf = (id: string) => bots.find((b) => b.id === id)?.name;
  const steps = triggersFor(stays).flatMap(({ id }) => {
    const title = titleAt(id);
    const here = workersAt(id, workflow);
    const lost = here.filter((worker) => left.includes(worker));
    if (!lost.length) return [];
    const names = new Intl.ListFormat("en").format(
      lost.map((bot) => nameOf(bot)!),
    );
    return lost.length < here.length
      ? `“${title}” loses ${names} and keeps its other bots.`
      : `“${title}” loses ${names}, becomes empty and starts nothing.`;
  });
  const { ci, final } = workflow;
  return !stays && ci && final && left.includes(ci) && !left.includes(final)
    ? [
        ...steps,
        `When CI failed, the bot that wrote the code gets the work back, and not ${nameOf(ci)}.`,
      ]
    : steps;
}

const listed = new Intl.ListFormat("en");

// What the workflow does without a click.
export function whatStarts(
  { on, openPR, ...workflow }: Workflow,
  bots: Bot[],
  // Without a code service, the bots review in Ducky and the work stays on this Mac.
  stays = false,
  // The name of another computer where it runs.
  where?: string,
  // Who merges, in a sentence. A team does not say it, only each project.
  merges = "You merge.",
): string {
  const { design, review = [], fix, final, conflicts } = workflow;
  const does = [
    ...(openPR && !stays ? ["opens the pull request"] : []),
    ...(review.length
      ? [`starts ${review.length} ${review.length > 1 ? "reviews" : "review"}`]
      : []),
    // Without a review on the code service, there is nothing to fix.
    ...(fix && bots.some((b) => (stays || b.comments) && review.includes(b.id))
      ? ["asks for the fix of the findings"]
      : []),
    ...(final ? ["starts a final check"] : []),
    ...(conflicts && !stays ? ["asks for the fix of conflicts"] : []),
  ];
  if (!on || (!does.length && !design))
    return `The workflow ${on ? "is empty" : "is off"}, so nothing starts by itself.`;
  return [
    ...(design ? ["Each task starts with a design."] : []),
    ...(does.length
      ? [
          `After you start a bot, the workflow ${listed.format(does)} by itself.`,
        ]
      : []),
    stays ? `The work stays on ${hereOn(where)}, and you merge.` : merges,
  ]
    .filter(Boolean)
    .join(" ");
}

// The rule of each reviewer of a team that does not always review, in their order.
export function conditionsOf({ bots, rules, workflow }: Team) {
  const reviewers = botsAt("review", workflow, bots);
  const first = alwaysReviews(reviewers.map((b) => useAt("review", b.kind)));
  return reviewers.flatMap((bot, i) => {
    const rule = rules.find((r) => r.botId === bot.id);
    return rule && i !== first ? [{ bot, rule }] : [];
  });
}

// Who owns this repository on its code service. Undefined without one.
export const ownerOf = (repository?: string) =>
  repository && hasCode({ repository })
    ? codeOf(repository).ownerOf(repository).toLowerCase() || undefined
    : undefined;

// The teams that a project can follow.
export const teamsWithBots = ({
  bots,
  teams = [],
}: Pick<Places, "bots" | "teams">): NamedTeam[] =>
  teams.filter(({ id }) => botsOf(bots, id).length);

// The team of a new project before the owner chooses, and why. None is a team too: then the
// project has bots of its own.
export function proposedTeam(
  repository: string,
  places: Pick<Places, "bots" | "teams">,
  commenter?: Pick<Commenter, "account">,
): { team?: NamedTeam; reason: string } {
  const teams = teamsWithBots(places);
  const owner = ownerOf(repository);
  if (!owner)
    return { reason: "This folder has no code service that says whose it is." };
  const known = teams.find((t) => t.owners?.includes(owner));
  const shown = codeOf(repository).ownerOf(repository);
  if (known)
    return {
      team: known,
      reason: `You chose ${known.name} last for a repository of ${shown}.`,
    };
  if (teams.length !== 1)
    return { reason: `You chose no team for a repository of ${shown} yet.` };
  const { reason, start } = firstChoice(repository, commenter);
  return { team: start ? teams[0] : undefined, reason };
}

// Whether a repository belongs to the owner, in words. `commenter` is absent when Ducky could
// not check.
export function firstChoice(
  repository: string,
  commenter?: Pick<Commenter, "account">,
): { start: boolean; reason: string } {
  if (!commenter)
    return {
      start: false,
      reason: "Ducky could not check whose repository this is.",
    };
  const { name, ownerOf } = codeOf(repository);
  const owner = ownerOf(repository);
  // An organization never has the name of an account.
  return owner.toLowerCase() === commenter.account.toLowerCase()
    ? {
        start: true,
        reason: `This repository belongs to your ${name} account.`,
      }
    : {
        start: false,
        reason: `This repository belongs to ${owner}, and not to your ${name} account.`,
      };
}
