import { type Bot, type Suggestion } from "./schema/bots.ts";
import { type Assignment, type LaunchRequest } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";

export const botsOf = (bots: Bot[] = [], sourceId?: string) =>
  bots.filter((b) => !b.deleted && b.sourceId === sourceId);

const plain = (name: string) => name.trim().normalize().toLowerCase();

// The other bot of the project that has this name.
export const namesake = (
  bots: Bot[],
  { id, name, sourceId }: Pick<Bot, "id" | "name" | "sourceId">,
) =>
  botsOf(bots, sourceId).find(
    (b) => b.id !== id && plain(b.name) === plain(name),
  );

export const nameTaken = (name: string) =>
  `Another bot of this project is called ${name}. Choose another name.`;

// The bots after a request that was accepted.
export const withBots = (bots: Bot[], saved: Bot[]): Bot[] => [
  ...bots.map((b) => saved.find((s) => s.id === b.id) ?? b),
  ...saved.filter((s) => !bots.some((b) => b.id === s.id)),
];

// Only what its older agents still show.
export const deletedBot = (bot: Bot): Bot => ({
  ...bot,
  instructions: "",
  deleted: true,
});

// The bot that started an agent. Work that another bot sent to it later does not
// change whose agent it is.
export function botOf(
  agentId: string,
  assignments: Assignment[] = [],
  bots: Bot[] = [],
) {
  const start = assignments.find(
    (a) => a.agentId === agentId && !a.existingAgentId,
  );
  return start?.botId ? bots.find((b) => b.id === start.botId) : undefined;
}

// The saved choices for a new bot. The second one for a job never copies the first,
// so that the two can be compared.
export function suggestedFor(
  suggestions: Suggestion[] = [],
  { sourceId, job }: { sourceId: string; job: ProfileId },
  bots: Bot[] = [],
) {
  const known = suggestions.filter(
    (s) => s.sourceId === sourceId && s.job === job,
  );
  const side = botsOf(bots, sourceId).some((b) => b.job === job)
    ? "second"
    : "first";
  return known.find((s) => s.side === side)?.settings;
}

// Why a launch cannot use its bot. The form shows a copy of the bot, which can be
// older than the bot.
export function botProblem(
  { bot, profile }: Pick<LaunchRequest, "bot" | "profile">,
  sourceId: string,
  bots: Bot[],
) {
  if (!bot) return;
  const current = botsOf(bots, sourceId).find((b) => b.id === bot.id);
  if (!current)
    return "This bot is no longer in this project. Choose another one.";
  if (current.job !== profile || current.instructions !== bot.instructions)
    return "This bot changed. Choose it again, then check the prompt.";
}
