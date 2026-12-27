import { Check, Plus } from "lucide-react";
import { useId, type ReactNode } from "react";
import { chatJobs } from "../../shared/chat.ts";
import { type Picture } from "../../shared/schema/bots.ts";
import {
  internalJobs,
  profileOf,
  profiles,
  type ProfileId,
} from "../../shared/schema/profiles.ts";
import { colorOf, Round } from "./BotTag.tsx";

export type Card = {
  id: string;
  picture?: Picture;
  // What stands for something without a picture.
  sign?: ReactNode;
  name: string;
  // Its job, or what it works on.
  details: string[];
  badge?: string;
  checked: boolean;
  disabled?: boolean;
  pick: () => void;
};

// One choice, as a group of radio buttons that look like cards.
export function Cards({
  legend,
  cards,
  disabled,
  children,
}: {
  legend: string;
  cards: Card[];
  disabled?: boolean;
  // A card that is not a choice.
  children?: ReactNode;
}) {
  const name = useId();
  return (
    <fieldset className="cards" disabled={disabled}>
      <legend>{legend}</legend>
      <div>
        {cards.map((card) => (
          <label key={card.id} className="mate" style={colorOf(card.picture)}>
            <input
              type="radio"
              name={name}
              checked={card.checked}
              disabled={card.disabled}
              onChange={card.pick}
            />
            <Round picture={card.picture}>{card.sign}</Round>
            <b>{card.name}</b>
            {card.details.map((text) => (
              <small key={text}>{text}</small>
            ))}
            {card.badge && <small className="badge">{card.badge}</small>}
            <span className="chosen" aria-hidden>
              <Check />
            </span>
          </label>
        ))}
        {children}
      </div>
    </fieldset>
  );
}

// Offers to create the bot that is missing.
export function CreateCard({
  reason,
  create,
}: {
  reason: string;
  create: () => void;
}) {
  const id = useId();
  return (
    <button
      className="mate create"
      aria-label="Create a bot"
      aria-describedby={id}
      onClick={create}
    >
      <Round>
        <Plus />
      </Round>
      <b>Create a bot</b>
      <small id={id}>{reason}</small>
    </button>
  );
}

// Only "Fix conflicts", the conversations of a project and Ducky itself ask for their
// jobs, and a run has no pull request.
export const canDo = (job: ProfileId, hasPR: boolean) =>
  !["conflict-fixer", ...internalJobs, ...chatJobs].includes(job) &&
  (hasPR || !profileOf(job).requiresPR);

// The jobs that need no pull request, for an agent without a bot.
export const jobCards = (
  job: ProfileId,
  change: (job: ProfileId) => void,
): Card[] =>
  profiles
    .filter((p) => canDo(p.id, false))
    .map((p) => ({
      id: p.id,
      picture: p.picture,
      name: p.job,
      details: [p.description],
      checked: p.id === job,
      pick: () => change(p.id),
    }));
