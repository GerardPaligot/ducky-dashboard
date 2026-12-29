import { Check, PenLine } from "lucide-react";
import { type ReactNode } from "react";
import { type Bot } from "../../shared/schema/bots.ts";
import { author, type Worker } from "../../shared/schema/workflows.ts";
import { authorName } from "../../shared/workflows-words.ts";
import { detailsOf } from "./BotChoice.tsx";
import { BotPicture } from "./BotTag.tsx";

// The bots that fit a step. A click chooses one, or takes it away where several fit.
export function BotList({
  name,
  bots,
  chosen,
  choose,
  byAuthor,
  none,
  full,
  more,
}: {
  name: string;
  bots: Bot[];
  chosen: Worker[];
  // Without a worker, nobody does it.
  choose: (worker?: Worker) => void;
  // The bot that wrote the code can do it.
  byAuthor?: boolean;
  // Nobody can be a choice.
  none?: boolean;
  // No other bot has a place.
  full?: boolean;
  // What a chosen bot has beside it.
  more?: (bot: Bot) => ReactNode;
}) {
  const option = (
    label: ReactNode,
    picked: boolean,
    worker?: Worker,
    beside?: ReactNode,
  ) => (
    <li key={worker ?? "nobody"}>
      <button
        type="button"
        className="bot-option"
        aria-pressed={picked}
        disabled={full && !picked}
        onClick={() => choose(worker)}
      >
        <Check aria-hidden />
        {label}
      </button>
      {beside}
    </li>
  );
  return (
    <ul className="bot-list" aria-label={name}>
      {byAuthor &&
        option(
          <>
            <PenLine aria-hidden />
            <b>{authorName}</b>
          </>,
          chosen.includes(author),
          author,
        )}
      {bots.map((bot) => {
        const picked = chosen.includes(bot.id);
        return option(
          <>
            <BotPicture picture={bot.picture} />
            <b>{bot.name}</b>
            {detailsOf(bot).map((kind) => (
              <small key={kind}>{kind}</small>
            ))}
          </>,
          picked,
          bot.id,
          picked && more?.(bot),
        );
      })}
      {none && option(<b>Nobody</b>, !chosen.length)}
    </ul>
  );
}
