import { basename } from "node:path";
import { isRename } from "../shared/bot-names.ts";
import { editProblem, placeOfEdit, withEdit } from "../shared/edits.ts";
import { outcomeOf, wayOf } from "../shared/follow.ts";
import { linkOf, type Facts } from "../shared/follow-sync.ts";
import { lacksAccount } from "../shared/schema/accounts.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type LaunchModel } from "../shared/schema/launch.ts";
import {
  isTeamId,
  type TeamAnswer,
  type TeamEdit,
  type TeamRequest,
} from "../shared/schema/team.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { toolName } from "../shared/tool-names.ts";
import { usesTool } from "../shared/services.ts";
import { computerOf } from "../shared/places.ts";
import { stable, teamNameOf, type Places } from "../shared/team.ts";
import { keptReads, type Reads, setupThere } from "./accounts-there.ts";
import { renameChats } from "./chats.ts";
import { type Context } from "./context.ts";
import { nameIn } from "./elsewhere.ts";
import { readAccounts } from "./launch-accounts.ts";
import { notInDucky } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Projects } from "./services.ts";
import { awayFrom } from "./linked.ts";
import { checkoutAt, runsOn } from "./located.ts";

// Whether bots and their workflow can be saved here: in a project, or in a team.
export const takesBots = (
  {
    projects,
    team,
  }: { projects: Pick<Projects, "enabled"> } & Pick<Context, "team">,
  sourceId: string,
) =>
  isTeamId(sourceId)
    ? team.teams().some((t) => t.id === sourceId)
    : projects.enabled().has(sourceId);

export const placesOf = ({
  bots,
  checks,
  harnesses,
  limits,
  team,
  workflows,
}: Context) =>
  ({
    bots: bots.list(),
    follows: team.follows(),
    harnesses: harnesses.list(),
    limits: limits.get(),
    teams: team.teams(),
    workflows: {
      ...{ saved: workflows.list(), runs: [] },
      ...{ rules: workflows.rules(), places: workflows.places() },
      ...{ merging: checks.merging(), answering: checks.answering() },
      approving: checks.approving(),
    },
  }) satisfies Places;

export function factsOf({
  projects,
}: Pick<Context, "projects">): Omit<Facts, "unusable"> {
  const enabled = projects.enabled();
  const linked = projects.list();
  const of = (id: string) => linked.find((p) => p.sourceId === id);
  return {
    isHere: (id) => enabled.has(id),
    nameOf: (id) => of(id)?.name ?? basename(id),
    repositoryOf: (id) => of(id)?.repository,
  };
}

// Reads each thing once, also for two bots that need it at the same time.
function once<T>() {
  const reads = new Map<string, Promise<T>>();
  return (key: string, read: () => Promise<T>) => {
    const value = reads.get(key) ?? read();
    reads.set(key, value);
    return value;
  };
}

// For one request about several bots.
export function readsOnce(services: Context["services"]): Reads {
  const lists = once<unknown>();
  return keptReads(
    services,
    <T>(key: string, read: () => Promise<T>) => lists(key, read) as Promise<T>,
  );
}

type Problem = ReturnType<Facts["unusable"]>;

// Why this bot could not start on the computer where the project runs. One that does not answer
// says nothing, so the start checks.
export async function problemThere(
  { projects, services }: Pick<Context, "projects" | "services">,
  sourceId: string,
  { name: bot, settings }: Pick<Bot, "name" | "settings">,
  reads?: Reads,
) {
  const { computer } = runsOn(projects, { sourceId });
  if (!computer) return;
  const how = { bot, reads };
  const { problem, state } = await setupThere(
    ...([services, settings, computer, how] as const),
  );
  if (!problem) return;
  const account = lacksAccount(state);
  return {
    why: account
      ? problem
      : `${bot} on ${nameIn(services, computer)}: ${problem}`,
    unsure: state === "unread" || undefined,
    account,
  };
}

// Whether the projects can use the setups of the bots, for one request. The rules of
// the teams cannot wait for a tool, so they learn what is not known yet, and start again.
export function checkSetups(ducky: Context) {
  const { directory, projects, services } = ducky;
  const reads = readsOnce(services);
  const known = new Map<string, Problem>();
  const asked = new Map<string, [string, Bot]>();
  const tools = once<Catalog>();
  const accounts = once<Awaited<ReturnType<typeof readAccounts>>>();
  const models = once<LaunchModel[]>();
  async function check(
    sourceId: string,
    { name, settings }: Bot,
  ): Promise<Problem> {
    const { model, orchestrator: id, provider, reasoning } = settings;
    const tool = orchestratorNames[id];
    const own = projects.list().filter((p) => p.sourceId === sourceId);
    if (own.length && !own.some((p) => usesTool(p, id)))
      return {
        why: `${name} uses ${tool}, and this project does not. Turn it on in the services of the project, or choose another tool for ${name}.`,
      };
    const catalog = await tools("", () => directory());
    const root = checkoutAt(projects, { sourceId })?.root;
    if (catalog.errors.includes(id))
      return { why: `${name}: ${catalog.reasons[id]}`, unsure: true };
    const source = catalog.sources.find((s) => s.project.id === root);
    const orchestrator = services.orchestrators.find((o) => o.id === id);
    // A computer that does not answer says nothing about its projects.
    const { computer } = runsOn(projects, { sourceId });
    const isAway = !!awayFrom(catalog, computer, id);
    if (!orchestrator || (!source?.handles[id] && !isAway))
      return {
        why: `${name} uses ${tool}, which does not have this project. Add the project to ${tool}, or choose another tool for ${name}.`,
      };
    const there = async (): Promise<Problem> => {
      const bot = { name, settings };
      const found = await problemThere(ducky, sourceId, bot, reads);
      return found && { why: found.why, ...(found.unsure && { unsure: true }) };
    };
    // This Mac knows nothing about the accounts of the computer where the project runs.
    if (computer && computerOf(settings.account) === computer) return there();
    const list = await accounts(`${id} ${provider}`, () =>
      readAccounts(services.tools, orchestrator, provider),
    );
    if (!Array.isArray(list))
      // Nobody knows more later about a tool that is gone.
      return {
        why: `${name}: ${list.body.error}`,
        ...(list.status !== 409 && { unsure: true as const }),
      };
    const account = list.find((a) => a.id === settings.account);
    const what = `${toolName(settings)} account of ${name}`;
    if (account?.unread)
      return {
        why: `${tool} could not check the ${what}. Try again.`,
        unsure: true,
      };
    if (!account?.usable)
      return {
        why: `The ${what} is signed out or not in ${tool} any more. Sign in there, or choose another account for ${name}.`,
      };
    if (!model) return there();
    const choices = await models(stable([id, provider, account.id]), () =>
      orchestrator.models(provider, account.id).catch(() => []),
    );
    if (!choices.length)
      return {
        why: `${tool} could not list the models for ${name}. Try again.`,
        unsure: true,
      };
    const found = choices.find((m) => m.id === model);
    if (!found || (reasoning && !found.thinkingOptionIds.includes(reasoning)))
      return {
        why: `The model or the reasoning level of ${name} is not in ${tool} any more. Choose another one for ${name}.`,
      };
    return there();
  }
  return {
    unusable(sourceId: string, bot: Bot, held?: string): Problem {
      const key = stable([sourceId, bot.name, bot.settings]);
      if (!known.has(key)) asked.set(key, [sourceId, bot]);
      const problem = known.get(key);
      return problem?.unsure && held ? { why: held } : problem;
    },
    isMissing: () => asked.size > 0,
    async learn() {
      const missing = [...asked];
      asked.clear();
      await Promise.all(
        missing.map(async ([key, setup]) =>
          known.set(key, await check(...setup)),
        ),
      );
    },
  };
}

// What a request does to every place, as `shared/follow.ts` says, or a refusal. `use` gets it
// at the same moment as the last computation, so a save in it has nothing before it.
export async function withOutcome<T>(
  ducky: Context,
  requestOf: (places: Places) => TeamRequest,
  use: (
    found: Extract<ReturnType<typeof outcomeOf>, { after: unknown }> & {
      before: ReturnType<typeof placesOf>;
      request: TeamRequest;
    },
  ) => T,
): Promise<Awaited<T>> {
  const setups = checkSetups(ducky);
  const lessons = ducky.lessonEngine.team.saving();
  for (;;) {
    const before = placesOf(ducky);
    const request = requestOf(before);
    const outcome = outcomeOf(request, before, {
      ...factsOf(ducky),
      unusable: setups.unusable,
    });
    const refused =
      "problem" in outcome ? undefined : lessons.problem(before, outcome.after);
    if (setups.isMissing()) await setups.learn();
    else if (lessons.isMissing()) await lessons.learn();
    else {
      if ("problem" in outcome)
        throw new Refusal(outcome.status, outcome.problem);
      if (refused) throw new Refusal(409, refused);
      return await use({ ...outcome, before, request });
    }
  }
}

// The same, for who only shows it.
export const outcomeNow = (
  ducky: Context,
  requestOf: (places: Places) => TeamRequest,
) => withOutcome(ducky, requestOf, (found) => found);

// Changes a team, what follows it, or how a project follows it.
export const changeTeam = (
  ducky: Context,
  asked: TeamRequest,
): Promise<Answer> =>
  withOutcome(
    ducky,
    () => asked,
    async ({ after, asks, before, projects, request, seen }) => {
      const shown = "seen" in request ? request.seen : undefined;
      if (asks && shown !== seen)
        return ok({
          confirm: { seen, changed: shown ? true : undefined, projects },
        } satisfies TeamAnswer);
      ducky.team.save(before, after);
      ducky.lessonEngine.team.settle();
      if (request.type !== "all" || !isRename(request.edit))
        await renameChats(ducky, before.bots, after.bots ?? []);
      const { workflows, ...saved } = placesOf(ducky);
      const { runs: _, ...work } = workflows;
      return ok({ saved: { ...saved, workflows: work } } satisfies TeamAnswer);
    },
  );

// The answer to the usual request of a form, when it cannot save its edit by itself. What
// follows a team changes only with `/api/team`, except a delete of a bot that is the
// project's own. Without an answer, nothing waited, so the request saves what this checked.
export function notPlain(
  ducky: Context,
  edit: TeamEdit,
): Answer | Promise<Answer> | undefined {
  const places = placesOf(ducky);
  const sourceId = placeOfEdit(edit, places);
  // A bot that is not there any more.
  if (!sourceId) return;
  if (!takesBots(ducky, sourceId)) return refuse(403, notInDucky);
  const way = wayOf(edit, places, factsOf(ducky));
  if (way === "here") return changeTeam(ducky, { type: "here", edit });
  if (way === "ask") {
    const team = linkOf(places, sourceId)?.team;
    return refuse(
      409,
      `${team ? "This project follows" : "Projects follow"} ${teamNameOf(places, team ?? sourceId)} now. Refresh the page, then make this change again.`,
    );
  }
  const problem = editProblem(edit, places);
  if (problem) return refuse(409, problem);
  // Nobody follows this team, so no owner has to be read.
  const refused =
    isTeamId(sourceId) &&
    ducky.lessonEngine.team.saving().problem(places, withEdit(places, edit));
  if (refused) return refuse(409, refused);
}
