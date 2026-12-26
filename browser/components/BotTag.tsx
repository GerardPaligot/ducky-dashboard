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
  Shrimp,
  Snail,
  Squirrel,
  Turtle,
  Worm,
} from "lucide-react";
import { botOf } from "../../shared/bots.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot, type Picture } from "../../shared/schema/bots.ts";
import { useDucky } from "../lib/ducky.ts";

const icons = {
  bird: Bird,
  bot: Robot,
  bug: Bug,
  cat: Cat,
  dog: Dog,
  duck: Duck,
  fish: Fish,
  panda: Panda,
  rabbit: Rabbit,
  rat: Rat,
  shrimp: Shrimp,
  snail: Snail,
  squirrel: Squirrel,
  turtle: Turtle,
  worm: Worm,
};

export function BotPicture({ picture }: { picture: Picture }) {
  const Icon = icons[picture];
  return <Icon className="bot-picture" aria-hidden />;
}

export const BotTag = ({ bot }: { bot: Pick<Bot, "name" | "picture"> }) => (
  <span className="bot-tag">
    <BotPicture picture={bot.picture} />
    <span>{bot.name}</span>
  </span>
);

// The bot that started an agent. The overview knows the launches of every project.
export function useBotOf() {
  const { data } = useDucky();
  return (agent: Pick<Agent, "id">) =>
    botOf(agent.id, data.assignments, data.bots);
}

export function AgentBot({ agent }: { agent: Agent }) {
  const bot = useBotOf()(agent);
  return bot ? <BotTag bot={bot} /> : null;
}
