// What the owner reads before a start, beside what starts: who continues it, and the warnings of
// the form.
import { codeName } from "../../services/index.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Commenter } from "../../shared/schema/comments.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  type buildStart,
  type StartFacts,
} from "../../shared/start-defaults.ts";
import { readersInShort, startNotes } from "../../shared/start-notes.ts";
import { plansOf, planSummary } from "../../shared/state/planned.ts";
import { blockers } from "../../shared/state/work.ts";
import { taskTitle } from "./common.ts";

const byId = (bots: Bot[] = [], id?: string) => bots.find((b) => b.id === id);

export const namesOf = (bots: Pick<Bot, "name">[]) =>
  bots.map((b) => b.name).join(", ");

type Team = ReturnType<typeof buildStart>["team"];

// Who continues the work, in the order of the page.
export function teamLines(
  team: Team,
  { bots }: Snapshot,
  author: string,
  {
    comments,
    steps,
  }: {
    comments?: Commenter;
    steps?: ReturnType<Team["after"]>;
  },
) {
  if (!team.on)
    return team.exists && team.offered
      ? ["Then: nobody continues, so you ask for the review and merge."]
      : [];
  const by = (step?: { bot?: { id: string } }) =>
    byId(bots, step?.bot?.id)?.name ?? author;
  const ends = team.stays
    ? "you take the work"
    : team.byDucky && !steps?.final?.byYou
      ? "Ducky merges"
      : "you merge";
  return [
    `Then: ${[
      steps?.local
        ? `${author} commits the work`
        : steps?.open
          ? `${author} opens the pull request`
          : "you open the pull request",
      team.wanted.length
        ? `review by ${namesOf(team.wanted)}`
        : "nobody reviews",
      steps?.fix && `${by(steps.fix)} fixes the findings`,
      steps?.final && team.checker && `final check by ${team.checker.name}`,
      ends,
    ]
      .filter(Boolean)
      .join(", then ")}.`,
    ...team.conditional
      .filter(({ bot }) => !team.always.includes(bot.id))
      .map(({ bot }) => `${bot.name} reviews only when the change needs it.`),
    ...(team.posting && comments
      ? [
          `The reviews are posted on ${codeName()} as ${comments.account}, and ${readersInShort[comments.audience]}.`,
        ]
      : []),
  ];
}

// What the owner reads before the code, beside what starts.
export function warningsOf(
  { overview, task, view }: StartFacts,
  {
    evaluated,
    profile,
    shared,
    team,
    undesigned,
  }: {
    evaluated: boolean;
    profile: ProfileId;
    shared: boolean;
    team: Team;
    undesigned?: string;
  },
) {
  const blocked = task && blockers(task);
  const planned = task
    ? plansOf(task, overview.agents, overview, view.prs)
    : [];
  return [
    ...(blocked
      ? [
          blocked.open.length
            ? `This task waits for ${blocked.open.map(taskTitle).join(", ")}.`
            : "This task waits for another one that Ducky could not read.",
        ]
      : []),
    ...planned.map((plan) => {
      const { detail, label } = planSummary(plan, overview);
      return `${label} for this task. ${detail.replace(/\.$/, "")}.`;
    }),
    ...startNotes({ evaluated, profile, shared }),
    ...(undesigned ? ["This task starts without a design."] : []),
    ...(team.withoutDesign.length
      ? [
          `${namesOf(team.withoutDesign)} ${team.withoutDesign.length > 1 ? "are" : "is"} left out, because there is no design.`,
        ]
      : []),
  ];
}
