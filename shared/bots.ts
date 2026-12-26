import { designs, formatOf } from "./designs.ts";
import { launchPrompt } from "./launch.ts";
import { type Bot, type Suggestion } from "./schema/bots.ts";
import {
  promptLimit,
  type Assignment,
  type LaunchRequest,
} from "./schema/launch.ts";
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

// The saved choices for a new bot.
export const suggestedFor = (
  suggestions: Suggestion[] = [],
  { sourceId, job }: { sourceId: string; job: ProfileId },
) =>
  suggestions.find((s) => s.sourceId === sourceId && s.job === job)?.settings;

// Why a launch cannot use its bot. The form shows a copy of the bot, which can be
// older than the bot.
export function botProblem(
  { bot, design, profile }: Pick<LaunchRequest, "bot" | "design" | "profile">,
  sourceId: string,
  bots: Bot[],
) {
  if (!bot) return;
  const current = botsOf(bots, sourceId).find((b) => b.id === bot.id);
  if (!current)
    return "This bot is no longer in this project. Choose another one.";
  if (
    current.job !== profile ||
    current.instructions !== bot.instructions ||
    (design?.kind === "write" && design.format !== formatOf(current))
  )
    return "This bot changed. Choose it again, then check the prompt.";
}

// Whether two copies of a bot start the same agent. Its name and picture do not count.
export const sameBot = <
  T extends Pick<
    Bot,
    "job" | "instructions" | "comments" | "createsIssues" | "format"
  > & { settings: Partial<Bot["settings"]> },
>(
  a: T,
  b: T,
) =>
  (
    ["job", "instructions", "comments", "createsIssues", "format"] as const
  ).every((key) => a[key] === b[key]) &&
  (
    ["orchestrator", "account", "provider", "model", "reasoning"] as const
  ).every((key) => a.settings[key] === b.settings[key]);

// How many characters a design prompt of this bot is over the limit, before the owner
// writes a direction. Its task is an issue with a long number.
export function formatExcess(
  {
    format,
    instructions,
    job,
    settings,
  }: Pick<Bot, "format" | "instructions" | "job"> & {
    settings: Pick<Bot["settings"], "provider" | "orchestrator">;
  },
  repository: string,
) {
  if (!designs(job)) return 0;
  const projectId = "";
  const prompt = launchPrompt(
    {
      ...{ requestId: "", projectId, profile: job, instructions: "" },
      taskId: repository.toLowerCase() + "#1000000",
      provider: settings.provider,
      orchestrator: settings.orchestrator,
      bot: { id: "", instructions },
      design: { kind: "write", format: formatOf({ format }) },
      includeRelated: false,
    },
    {
      ...{ agents: [], errors: {}, issues: [], prs: [], tasks: [] },
      projects: [
        {
          ...{ id: projectId, sourceId: "", workspaceId: "", name: "" },
          ...{ workspaceName: "", tasks: { tracker: "github" }, repository },
        },
      ],
    },
  );
  return Math.max(0, prompt.length - promptLimit.project);
}
