// What the owner reads before a start, beside what starts: who continues it, and the warnings of
// the form.
import { codeName } from "../../services/index.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Condition } from "../../shared/schema/plans.ts";
import { type Commenter } from "../../shared/schema/comments.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type NextSteps } from "../../shared/schema/launch.ts";
import { type teamOf } from "../../shared/start-build.ts";
import { type StartFacts } from "../../shared/start-defaults.ts";
import { thereNote } from "../../shared/occupied.ts";
import { reviewsWhen } from "../../shared/rules.ts";
import {
  accountNote,
  leftOutNote,
  readersInShort,
  startNotes,
} from "../../shared/start-notes.ts";
import { plannedNote, plannedOn } from "../../shared/state/planned.ts";
import { blockers, uncheckedNote } from "../../shared/state/work.ts";
import { taskName } from "../../shared/tasks.ts";
import { taskTitle } from "./common.ts";

const byId = (bots: Bot[] = [], id?: string) => bots.find((b) => b.id === id);

export const namesOf = (bots: Pick<Bot, "name">[]) =>
  bots.map((b) => b.name).join(", ");

const shownLength = 300;

// The text of a task that Ducky gives to the agent, because no command of the agent reads it.
export function textLine({ body, taskId }: { body: string; taskId: string }) {
  const text = body.trim();
  if (!text) return [];
  return text.length > shownLength
    ? `Text of ${taskName(taskId)}: ${text.slice(0, shownLength).trim()}… --prompts prints all of it.`
    : `Text of ${taskName(taskId)}: ${text}`;
}

type Team = ReturnType<typeof teamOf>;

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
    steps?: NextSteps;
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
      .map(({ bot, ...when }) => reviewsWhen(bot.name, when)),
    ...(team.posting && comments
      ? [
          `The reviews are posted on ${codeName()} as ${comments.account}, and ${readersInShort[comments.audience]}.`,
        ]
      : []),
  ];
}

// What the owner reads before the code, beside what starts.
export function warningsOf(
  { overview, pr, project, task, view }: StartFacts,
  {
    author,
    awaited,
    evaluated,
    profile,
    shared,
    team,
    undesigned,
  }: {
    // The agent that exists and gets the work.
    author: Parameters<typeof accountNote>[0] | undefined;
    // What it waits for, if it starts later.
    awaited: Condition | undefined;
    evaluated: boolean;
    profile: ProfileId;
    shared: boolean;
    team: Team;
    undesigned?: string;
  },
) {
  const blocked = task && blockers(task);
  const there =
    awaited &&
    thereNote({ project, task, pr, condition: awaited }, overview, view.prs);
  const account = author && accountNote(author);
  return [
    ...(blocked
      ? [
          [
            ...(blocked.open.length
              ? [`Blocked by ${blocked.open.map(taskTitle).join(", ")}.`]
              : ["This task may be blocked."]),
            ...(blocked.unchecked ? [uncheckedNote(blocked.unchecked)] : []),
          ].join(" "),
        ]
      : []),
    ...plannedOn(task, overview, view.prs).map((plan) =>
      plannedNote(plan, overview),
    ),
    ...(there ? [there] : []),
    ...(account ? [account] : []),
    ...startNotes({ evaluated, profile, shared }),
    ...(undesigned ? ["This task starts without a design."] : []),
    ...(team.withoutDesign.length ? [leftOutNote(team.withoutDesign)] : []),
  ];
}
