import {
  Bird,
  Bot as Robot,
  Bug,
  Cat,
  Dog,
  Duck,
  Fish,
  Panda,
  Rabbit,
  Rat,
  Shell,
  Shrimp,
  Snail,
  Squirrel,
  Turtle,
  Worm,
  type LucideIcon,
} from "lucide-react";
import { type CSSProperties, type ReactNode } from "react";
import { botOf } from "../../shared/bots.ts";
import { talkOf } from "../../shared/chat.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Picture } from "../../shared/schema/pictures.ts";
import { botUse } from "../../shared/schema/kinds.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { detailsOf } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";

// Each picture has its own color, a hue in degrees. The theme sets how light it is.
const looks: Record<Picture, { icon: LucideIcon; hue: number }> = {
  shrimp: { icon: Shrimp, hue: 10 },
  cat: { icon: Cat, hue: 36 },
  squirrel: { icon: Squirrel, hue: 61 },
  dog: { icon: Dog, hue: 87 },
  duck: { icon: Duck, hue: 100 },
  snail: { icon: Snail, hue: 113 },
  turtle: { icon: Turtle, hue: 139 },
  panda: { icon: Panda, hue: 164 },
  fish: { icon: Fish, hue: 190 },
  bot: { icon: Robot, hue: 216 },
  bird: { icon: Bird, hue: 241 },
  rat: { icon: Rat, hue: 267 },
  worm: { icon: Worm, hue: 293 },
  rabbit: { icon: Rabbit, hue: 319 },
  bug: { icon: Bug, hue: 344 },
  shell: { icon: Shell, hue: 23 },
};

// Gives an element and what it holds the color of a picture.
export const colorOf = (picture?: Picture) =>
  (picture && { "--hue": looks[picture].hue }) as CSSProperties | undefined;

export function BotPicture({ picture }: { picture: Picture }) {
  const Icon = looks[picture].icon;
  return <Icon className="bot-picture" style={colorOf(picture)} aria-hidden />;
}

// The same picture in a round shape. Someone who is not a bot has another sign there.
// It is dashed for an agent that did not start yet.
export const Round = ({
  picture,
  planned,
  children,
}: {
  picture?: Picture;
  planned?: boolean;
  children?: ReactNode;
}) => (
  <span
    className={planned ? "round planned" : "round"}
    style={colorOf(picture)}
    aria-hidden
  >
    {picture ? <BotPicture picture={picture} /> : children}
  </span>
);

export const BotTag = ({
  bot,
  use,
}: {
  bot: Pick<Bot, "name" | "picture">;
  // What it does here.
  use?: ProfileId;
}) => (
  <span className="bot-tag">
    <BotPicture picture={bot.picture} />
    <span>{use ? botUse(bot, use) : bot.name}</span>
  </span>
);

// The kind of a bot just after its name, where the owner chooses it or reads what it is.
export const BesideName = ({ bot }: { bot: Pick<Bot, "name" | "kind"> }) =>
  detailsOf(bot).map((kind) => (
    <span key={kind} className="beside-name">
      {" · " + kind}
    </span>
  ));

// The teammate of a conversation, or the bot that started an agent. The overview knows
// both for every project.
export function useBotOf() {
  const { data } = useDucky();
  return ({ id }: Pick<Agent, "id">) => {
    const chat = data.chats?.find((c) => c.agentId === id);
    // One without a teammate has none, whoever started its agent before.
    return chat
      ? data.bots?.find((b) => b.id === chat.botId)
      : botOf(id, data.assignments, data.bots);
  };
}

export function AgentBot({
  agent,
  detailed,
}: {
  agent: Agent;
  // Also says what the agent was started for.
  detailed?: boolean;
}) {
  const { data } = useDucky();
  const bot = useBotOf()(agent);
  const useOf = () =>
    data.chats?.some((c) => c.agentId === agent.id)
      ? talkOf(bot)
      : data.assignments?.find(
          (a) => a.agentId === agent.id && !a.existingAgentId,
        )?.profile;
  return bot ? <BotTag bot={bot} use={detailed ? useOf() : undefined} /> : null;
}
