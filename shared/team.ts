// The usual bots and workflow of the owner, and how they are copied. The page, the server
// and the demo share this, so the form shows what is then saved.
import { botsOf, formatExcess, namesake, nameTaken } from "./bots.ts";
import { firstLimits, limitsOf } from "./limits.ts";
import { alwaysReviews } from "./rules.ts";
import { type Bot } from "./schema/bots.ts";
import { type Commenter } from "./schema/comments.ts";
import { type ReviewRule } from "./schema/rules.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { teamId, type CopyRequest } from "./schema/team.ts";
import { author, type Worker, type Workflow } from "./schema/workflows.ts";
import {
  botsAt,
  healerOf,
  titleAt,
  triggers,
  useAt,
  workersAt,
  workflowOf,
} from "./workflows.ts";

export const teamName = "My team";

// The bots of a project or of My team, and how they work together.
export type Team = {
  bots: Bot[];
  workflow: Workflow;
  // How many can review one pull request.
  reviewers: number;
  rules: ReviewRule[];
};

type Places = Pick<Snapshot, "bots" | "limits" | "workflows">;

// Without the bots that were deleted or do not fit their step any more.
export function teamAt(
  sourceId: string,
  { bots, limits, workflows }: Places,
): Team {
  const own = botsOf(bots, sourceId);
  const saved = workflowOf(workflows?.saved, sourceId);
  const review = botsAt("review", saved, own).map((b) => b.id);
  const only = (id: "fix" | "conflicts"): Worker | undefined =>
    saved[id] === author ? author : botsAt(id, saved, own)[0]?.id;
  return {
    bots: own,
    workflow: {
      ...{ sourceId, on: saved.on, openPR: saved.openPR },
      review: review.length ? review : undefined,
      fix: only("fix"),
      final: botsAt("final", saved, own)[0]?.id,
      ci: healerOf(saved, own)?.id,
      conflicts: only("conflicts"),
    },
    reviewers: limitsOf(limits, sourceId).reviewers,
    rules: (workflows?.rules ?? []).filter(
      (r) => r.sourceId === sourceId && review.includes(r.botId),
    ),
  };
}

// The same text for the same content, whatever the order of its fields.
const stable = (value: unknown): string =>
  JSON.stringify(value, (_, part) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

// Changes when one of the two changes. It finds a mistake, and proves nothing: a page
// cannot wait for a cryptographic one while it draws.
export function versionOf(from: string, to: string, places: Places) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const char of stable([teamAt(from, places), teamAt(to, places)])) {
    const code = char.codePointAt(0)!;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return [a, b].map((n) => (n >>> 0).toString(36)).join("x");
}

// Whether a copy also takes the workflow and the number of reviewers. A project that has
// bots keeps its own.
export const isWhole = (to: string, places: Places) =>
  to === teamId || !botsOf(places.bots, to).length;

// The bots that a copy can take: all, or those whose kind a project with bots lacks.
export function offered(from: string, to: string, places: Places) {
  const there = isWhole(to, places) ? [] : botsOf(places.bots, to);
  return botsOf(places.bots, from).filter(
    ({ kind }) => !there.some((b) => b.kind === kind),
  );
}

// What a copy adds. It says nothing about who merges, which is never copied.
export type Copy = {
  bots: Bot[];
  // Absent when the project keeps its own.
  whole?: Pick<Team, "workflow" | "reviewers" | "rules">;
};

export function copyOf(
  { bots, from, to }: Pick<CopyRequest, "bots" | "from" | "to">,
  places: Places,
): Copy {
  const team = teamAt(from, places);
  // Without what the update that gave each bot a kind still asks about the original.
  const copies = bots.flatMap(({ from, ...changed }): Bot[] => {
    const original = team.bots.find((b) => b.id === from);
    if (!original) return [];
    const { was: _, alike: __, ...bot } = original;
    return [{ ...bot, ...changed, sourceId: to }];
  });
  if (!isWhole(to, places)) return { bots: copies };
  const ids = new Map(bots.map((b) => [b.from, b.id]));
  const copied = (worker?: string) =>
    worker === author ? author : ids.get(worker ?? "");
  const { workflow } = team;
  const review = workflow.review?.flatMap((id) => ids.get(id) ?? []);
  return {
    bots: copies,
    whole: {
      workflow: {
        ...{ sourceId: to, on: workflow.on, openPR: workflow.openPR },
        review: review?.length ? review : undefined,
        fix: copied(workflow.fix),
        final: ids.get(workflow.final ?? ""),
        ci: ids.get(workflow.ci ?? ""),
        conflicts: copied(workflow.conflicts),
      },
      reviewers: team.reviewers,
      rules: team.rules.flatMap((rule) => {
        const botId = ids.get(rule.botId);
        return botId ? [{ ...rule, sourceId: to, botId }] : [];
      }),
    },
  };
}

// This request was done already: its answer was lost, or it was sent twice.
export const isCopied = (
  { bots, to }: Pick<CopyRequest, "bots" | "to">,
  known: Bot[] = [],
) =>
  bots.every(({ id }) => known.some((b) => b.id === id && b.sourceId === to));

export const changedTeam =
  "My team or this project changed since you opened this form. Check it again.";

// Why a copy cannot be saved. `repository` is the one of the project that gets it.
export function copyProblem(
  request: CopyRequest,
  places: Places,
  repository?: string,
): string | undefined {
  const { bots, from, seen, to } = request;
  const known = places.bots ?? [];
  const choices = offered(from, to, places);
  if (
    seen !== versionOf(from, to, places) ||
    bots.some(
      (bot) =>
        !choices.some((b) => b.id === bot.from) ||
        known.some((b) => b.id === bot.id),
    )
  )
    return changedTeam;
  const copies = copyOf(request, places).bots;
  // The ones of My team are replaced, so their names are free.
  const after = [...(to === teamId ? [] : known), ...copies];
  const taken = copies.find((b) => namesake(after, b));
  if (taken) return nameTaken(taken);
  for (const bot of repository ? copies : []) {
    const excess = formatExcess(bot, repository!);
    if (excess)
      return `The format of the design of ${bot.name} is ${excess} characters too long for this project. Shorten it in ${teamName}, or leave this bot out.`;
  }
}

// What every place holds after a copy that was accepted. Who merges is with the projects
// that the owner changed, so without a line it is the owner.
export function withCopy<T extends Places>(
  places: T,
  { bots, whole }: Copy,
  to: string,
): T {
  const { limits, workflows } = places;
  const others = <R extends { sourceId: string }>(list: R[] = []) =>
    list.filter((r) => r.sourceId !== to);
  return {
    ...places,
    bots: [
      ...(to === teamId ? others(places.bots) : (places.bots ?? [])),
      ...bots,
    ],
    ...(whole && {
      limits: {
        ...(limits ?? firstLimits),
        projects: [
          ...others(limits?.projects),
          { ...limitsOf(limits, to), reviewers: whole.reviewers },
        ],
      },
      workflows: {
        ...(workflows ?? { runs: [] }),
        saved: [...others(workflows?.saved), whole.workflow],
        rules: [...others(workflows?.rules), ...whole.rules],
        merging: workflows?.merging?.map((m) =>
          m.sourceId === to ? { ...m, by: "you", since: undefined } : m,
        ),
        answering: workflows?.answering?.map((a) =>
          a.sourceId === to ? { ...a, by: "you" } : a,
        ),
      },
    }),
  };
}

// What the workflow loses without these bots, a sentence for each step.
export function lostSteps(
  { bots, workflow }: Team,
  left: string[],
  inDucky = false,
): string[] {
  const nameOf = (id: string) => bots.find((b) => b.id === id)?.name;
  const steps = triggers.flatMap(({ id }) => {
    const title = titleAt(id, inDucky);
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
  return ci && final && left.includes(ci) && !left.includes(final)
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
): string {
  const { review = [], fix, final, conflicts } = workflow;
  const does = [
    ...(openPR ? ["opens the pull request"] : []),
    ...(review.length
      ? [`starts ${review.length} ${review.length > 1 ? "reviews" : "review"}`]
      : []),
    // Without a review on GitHub, there is nothing to fix.
    ...(fix && bots.some((b) => b.comments && review.includes(b.id))
      ? ["asks for the fix of the findings"]
      : []),
    ...(final ? ["starts a final check"] : []),
    ...(conflicts ? ["asks for the fix of conflicts"] : []),
  ];
  if (!on || !does.length)
    return `The workflow ${on ? "is empty" : "is off"}, so nothing starts by itself.`;
  return `After you start a bot, the workflow ${listed.format(does)} by itself. You merge.`;
}

// The rule of each reviewer of a copy that does not always review, in their order.
export function conditionsOf({ bots, whole }: Copy) {
  const reviewers = whole ? botsAt("review", whole.workflow, bots) : [];
  const first = alwaysReviews(reviewers.map((b) => useAt("review", b.kind)));
  return reviewers.flatMap((bot, i) => {
    const rule = whole!.rules.find((r) => r.botId === bot.id);
    return rule && i !== first ? [{ bot, rule }] : [];
  });
}

// Whether a new project starts with My team before the owner chooses, and why.
// `commenter` is absent when Ducky could not check.
export function firstChoice(
  repository: string,
  commenter?: Pick<Commenter, "account">,
): { start: boolean; reason: string } {
  if (!commenter)
    return {
      start: false,
      reason: "Ducky could not check whose repository this is.",
    };
  const [owner] = repository.split("/");
  // An organization never has the name of an account.
  return owner.toLowerCase() === commenter.account.toLowerCase()
    ? { start: true, reason: "This repository belongs to your GitHub account." }
    : {
        start: false,
        reason: `This repository belongs to ${owner}, and not to your GitHub account.`,
      };
}
