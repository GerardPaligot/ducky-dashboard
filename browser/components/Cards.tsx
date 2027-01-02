import { Check, Plus } from "lucide-react";
import { useId, type ReactNode } from "react";
import { type Picture } from "../../shared/schema/pictures.ts";
import { usesHere } from "../../shared/uses.ts";
import { kindFor, kindOf, kinds } from "../../shared/schema/kinds.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import { colorOf, Round } from "./BotTag.tsx";

export type Card = {
  id: string;
  picture?: Picture;
  // What stands for something without a picture.
  sign?: ReactNode;
  name: string;
  // Its kind, or what it does or works on.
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
            {(card.picture || card.sign) && (
              <Round picture={card.picture}>{card.sign}</Round>
            )}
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

// What an agent can do, when there are several choices.
export const workCards = (
  uses: readonly ProfileId[],
  chosen: ProfileId | undefined,
  pick: (use: ProfileId) => void,
  // Without a bot, each use has the picture of its kind.
  pictures = false,
): Card[] =>
  uses.map((id) => ({
    id,
    picture: pictures ? kindOf(kindFor(id)).picture : undefined,
    name: profileOf(id).use,
    details: [profileOf(id).description],
    checked: id === chosen,
    pick: () => pick(id),
  }));

// What an agent without a bot can do on a task.
export const taskUses = [
  ...new Set(kinds.flatMap((k) => usesHere(k.id, "outside"))),
];
