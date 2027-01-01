import { withPlaces, type Harnesses } from "./harness.ts";
import { workId } from "../services/none/index.ts";
import { hasCode, repositoryList } from "./tasks.ts";
import { designs, formatOf } from "./designs.ts";
import { launchPrompt } from "./launch.ts";
import { type Bot, type KeepRequest, type Suggestion } from "./schema/bots.ts";
import {
  promptLimit,
  type Assignment,
  type LaunchRequest,
} from "./schema/launch.ts";
import { hasUse, usesOf, type KindId } from "./schema/kinds.ts";
import { ownJob, type OwnJob } from "./schema/own-job.ts";
import { isTeamId } from "./schema/team.ts";
import { withServices } from "./services.ts";

export const botsOf = (bots: Bot[] = [], sourceId?: string) =>
  bots.filter((b) => !b.deleted && b.sourceId === sourceId);

export const plain = (name: string) => name.trim().normalize().toLowerCase();

// The other bot of the project that has this name.
export const namesake = (
  bots: Bot[],
  { id, name, sourceId }: Pick<Bot, "id" | "name" | "sourceId">,
) =>
  botsOf(bots, sourceId).find(
    (b) => b.id !== id && plain(b.name) === plain(name),
  );

export const nameTaken = ({ name, sourceId }: Pick<Bot, "name" | "sourceId">) =>
  `Another bot of ${isTeamId(sourceId) ? "this team" : "this project"} is called ${name.trim()}. Choose another name.`;

// A bot after the owner answered one of the questions of `mergedBots` about it.
function answered(
  { was, alike, ...bot }: Bot,
  question: KeepRequest["question"],
): Bot {
  const instructed = was === "custom";
  return question === "instructed"
    ? { ...bot, ...(!instructed && was && { was }), ...(alike && { alike }) }
    : { ...bot, ...(instructed && { was }) };
}

// The bots after a request that was accepted. A change of a bot shows that its owner
// looked at it, but only another kind says something about the bots that share its kind.
export const withBots = (bots: Bot[], saved: Bot[]): Bot[] => [
  ...bots.map((b) => {
    const value = saved.find((s) => s.id === b.id);
    if (!value || value.kind !== b.kind) return value ?? b;
    const { was, alike } = answered(b, "instructed");
    return { ...value, ...(was && { was }), ...(alike && { alike }) };
  }),
  ...saved.filter((s) => !bots.some((b) => b.id === s.id)),
];

// A bot as a request can save it. Ducky keeps the marks of its update itself.
export const asSaved = ({
  deleted: _,
  was: __,
  alike: ___,
  ...bot
}: Bot): Bot => bot;

// Only what its older agents still show.
export const deletedBot = ({ was: _, alike: __, ...bot }: Bot): Bot => ({
  ...bot,
  instructions: "",
  deleted: true,
});

// The bots after the owner looked at some of them and changed nothing. See `mergedBots`.
export const keptBots = (
  bots: Bot[],
  { ids, question }: Pick<KeepRequest, "ids" | "question">,
): Bot[] => bots.map((b) => (ids.includes(b.id) ? answered(b, question) : b));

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

// The saved choices for a new bot: those of the first use of its kind that has some.
export const suggestedFor = (
  suggestions: Suggestion[] = [],
  { sourceId, kind }: { sourceId: string; kind: KindId },
) =>
  usesOf(kind).flatMap(
    (use) =>
      suggestions.find((s) => s.sourceId === sourceId && s.use === use) ?? [],
  )[0]?.settings;

// The bots of a project that the owner has to look at after the update that gave each one
// a kind: those that share a kind now, and those that only followed their instructions.
export function mergedBots(bots: Bot[] = [], sourceId?: string) {
  const own = botsOf(bots, sourceId);
  const kinds = new Set(own.map((b) => b.kind));
  return {
    alike: [...kinds]
      .map((kind) => ({ kind, bots: own.filter((b) => b.kind === kind) }))
      // The owner wants a new one beside the only one that is left from before.
      .filter(({ bots }) => bots.filter((b) => b.alike).length > 1),
    instructed: own.filter((b) => b.was === "custom"),
  };
}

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
  if (!hasUse(current.kind, profile))
    return `${current.name} cannot do this any more. Refresh the page, then choose again.`;
  if (
    current.instructions !== bot.instructions ||
    (design?.kind === "write" && design.format !== formatOf(current))
  )
    return "This bot changed. Choose it again, then check the prompt.";
}

const sameJob = (a?: OwnJob, b?: OwnJob) => {
  const [one, other] = [a, b].map((j) => JSON.stringify(j && ownJob.parse(j)));
  return one === other;
};

// Whether two copies of a bot start the same agent. Its name and picture do not count.
export const sameBot = <
  T extends Pick<
    Bot,
    "kind" | "instructions" | "comments" | "createsIssues" | "format" | "job"
  > & { settings: Partial<Bot["settings"]> },
>(
  a: T,
  b: T,
) =>
  (
    ["kind", "instructions", "comments", "createsIssues", "format"] as const
  ).every((key) => a[key] === b[key]) &&
  sameJob(a.job, b.job) &&
  (
    ["orchestrator", "account", "provider", "model", "reasoning"] as const
  ).every((key) => a.settings[key] === b.settings[key]);

// How many characters a design prompt of this bot is over the limit, before the owner
// writes a direction. Its task is an issue with a long number, or work without its text.
export function formatExcess(
  {
    format,
    instructions,
    kind,
    settings,
    sourceId,
  }: Pick<Bot, "format" | "instructions" | "kind" | "sourceId"> & {
    settings: Pick<Bot["settings"], "provider" | "orchestrator">;
  },
  repository: string,
  // Those after a change that is not saved yet.
  places?: Harnesses,
) {
  const profile = usesOf(kind).find(designs);
  if (!profile) return 0;
  const projectId = "";
  const list = repositoryList();
  const write = () =>
    launchPrompt(
      {
        ...{ requestId: "", projectId, profile, instructions: "" },
        taskId: hasCode({ repository })
          ? list.idIn(repository, 1000000)
          : workId("00000000-0000-4000-8000-000000000000"),
        provider: settings.provider,
        orchestrator: settings.orchestrator,
        bot: { id: "", instructions },
        design: { kind: "write", format: formatOf({ format }) },
        includeRelated: false,
      },
      {
        ...{ agents: [], errors: {}, prs: [], tasks: [] },
        projects: [
          withServices({
            ...{ id: projectId, sourceId, workspaceId: "", name: "" },
            ...{ workspaceName: "", tasks: list.source, repository },
          }),
        ],
      },
    );
  const prompt = places ? withPlaces(places, write) : write();
  return Math.max(0, prompt.length - promptLimit.project);
}
