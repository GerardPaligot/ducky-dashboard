import { codeName } from "../../services/index.ts";
import { type ReactNode } from "react";
import { reviewersName } from "../../shared/limits.ts";
import { conditionOf } from "../../shared/rules.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  conditionsOf,
  lostSteps,
  whatStarts,
  type Team,
} from "../../shared/team.ts";
import { detailsOf } from "./BotChoice.tsx";
import { BotPicture } from "./BotTag.tsx";
import { CommenterNote, type useCommenter } from "./Commenter.tsx";

// The bots of a form that takes several at once. The owner can leave out each of them.
export const PickedBots = ({
  bots,
  left,
  onLeft,
  children,
  inDucky,
}: {
  bots: Bot[];
  left: string[];
  onLeft: (left: string[]) => void;
  // What the form says about a bot that it takes.
  children: (bot: Bot) => ReactNode;
  // Without a code service, nothing is posted.
  inDucky?: boolean;
}) => (
  <ul className="picked-bots launch-form">
    {bots.map((bot) => {
      const isLeft = left.includes(bot.id);
      return (
        <li key={bot.id} className="panel" aria-label={bot.name}>
          <label className="picked-bot">
            <input
              type="checkbox"
              checked={!isLeft}
              onChange={() =>
                onLeft(
                  isLeft
                    ? left.filter((id) => id !== bot.id)
                    : [...left, bot.id],
                )
              }
            />
            <BotPicture picture={bot.picture} />
            <b>{bot.name}</b>
            {isLeft && <small>Left out</small>}
          </label>
          {!isLeft && (
            <>
              {detailsOf(bot).map((kind) => (
                <small key={kind}>{kind}</small>
              ))}
              {children(bot)}
              {bot.comments && !inDucky && (
                <small>Posts its reviews on {codeName()}</small>
              )}
              {bot.createsIssues && <small>Can create issues</small>}
            </>
          )}
        </li>
      );
    })}
  </ul>
);

// What the bots do together, for those that are still chosen.
export function TeamNotes({
  from,
  left,
  team,
  commenting,
  advice,
  stays,
  on,
}: {
  // Where the bots come from, with all of them.
  from: Team;
  left: string[];
  // What they become.
  team: Team;
  // Who would post their reviews. Absent for My team, where none does.
  commenting?: ReturnType<typeof useCommenter>;
  // What to check in the lists of files.
  advice: string;
  // The work of this project stays on this Mac.
  stays?: boolean;
  // The name of the other computer where it stays.
  on?: string;
}) {
  const conditions = conditionsOf(team);
  return (
    <div className="team-notes">
      <p>{whatStarts(team.workflow, team.bots, stays, on)}</p>
      <p>
        {reviewersName}: {team.reviewers}
      </p>
      {commenting && team.bots.some((b) => b.comments) && (
        <CommenterNote {...commenting} short />
      )}
      {lostSteps(from, left, stays).map((step) => (
        <p key={step} className="waiting">
          {step}
        </p>
      ))}
      {conditions.map(({ bot, rule }) => (
        <p key={bot.id}>
          {bot.name} reviews only when {conditionOf(rule)}.
          {rule.files && (
            <span className="rule-files" aria-label={"List of " + bot.name}>
              {rule.files.map((line) => (
                <code key={line}>{line}</code>
              ))}
            </span>
          )}
        </p>
      ))}
      {conditions.some(({ rule }) => rule.files) && <p>{advice}</p>}
    </div>
  );
}
