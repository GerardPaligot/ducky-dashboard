import { createHash } from "node:crypto";
import { botProblem, botsOf } from "../shared/bots.ts";
import {
  canCreateIssues,
  chatJob,
  chatMessage,
  chatPrompt,
  fillLead,
  leadJob,
  noPlans,
  talkOf,
} from "../shared/chat.ts";
import { notNow } from "../shared/ideas.ts";
import { compassNames } from "../shared/launch-compass.ts";
import { justLaunched } from "../shared/launch.ts";
import { toolOff, usesTool } from "../shared/services.ts";
import { hasCode, hasList } from "../shared/tasks.ts";
import { providerOf } from "../shared/tool-names.ts";
import { chatName, isNamed } from "../shared/names.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type Chat,
  type ChatAsk,
  type ChatRequest,
  type ChatStart,
} from "../shared/schema/chats.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { type Context } from "./context.ts";
import { lacksSkills, notSetUp } from "./elsewhere.ts";
import { chooseAccount, validateModel } from "./launch-accounts.ts";
import { hashOf, newKey } from "./leads.ts";
import { accessTo, findLinked, hiddenIn, linkedProjects } from "./linked.ts";
import { agentGone, notListed, silence, unknownProject } from "./messages.ts";
import { sourceRef, type Catalog } from "./orchestrators/index.ts";
import { NotStarted } from "./refusal.ts";
import { OpenedTerminal } from "./orchestrators/tools.ts";
import { errorIn, ok, refuse, type Answer } from "./route.ts";
import { inBatches } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { explained } from "./tools.ts";
import { alone } from "./worktrees.ts";
import { computerOf } from "../shared/places.ts";
import { rootsOf, runsOn } from "./located.ts";

// The starts that a tool has not answered yet.
const starting = new Set<string>();

// What an agent that is a conversation does not have.
export const unlinked = {
  reusable: false,
  ...{ launchId: undefined, taskId: undefined },
  ...{ prNumber: undefined, prVia: undefined },
  ...{ prRepository: undefined, branchRepository: undefined },
};

// Tells which agent is the conversation of which project.
export function createChats({
  chats,
  projects,
}: Pick<Stores, "chats" | "projects">) {
  const known = (): Omit<Chat, "state">[] =>
    chats.list().map((saved) => {
      // One that was linked has none.
      const launch = saved.agentId ? undefined : projects.assignment(saved.id);
      return {
        ...saved,
        botId: saved.botId ?? launch?.botId,
        agentId: saved.agentId ?? launch?.agentId,
      };
    });

  // An older version knows one conversation of each project. It can have given its agent
  // or its teammate to another one, and the choice that the owner made there wins.
  const seen = new Set<string>();
  for (const { id, projectId, botId = "", agentId = id } of known()) {
    const places = [`${projectId} ${botId}`, agentId];
    if (places.some((place) => seen.has(place))) chats.remove(id);
    else places.forEach((place) => seen.add(place));
  }

  // The project of each agent that is a conversation. A project without a page has no
  // button, so its conversation is an agent like the others until the page is back.
  function owners(catalog: Catalog) {
    const saved = known();
    if (!saved.length) return new Map<string, string>();
    const shown = new Set(
      linkedProjects(projects, catalog).shown.map((p) => p.id),
    );
    return new Map(
      saved.flatMap(({ agentId, projectId }) =>
        agentId && shown.has(projectId) ? [[agentId, projectId] as const] : [],
      ),
    );
  }

  function stateOf(
    { id, projectId, agentId, orchestrator }: Omit<Chat, "state">,
    catalog: Catalog,
  ): Chat["state"] {
    const launch = projects.assignment(id);
    if (!agentId)
      return { kind: starting.has(id) ? "starting" : "unconfirmed" };
    const { agents, errors, older, absent } = catalog;
    // After one failure, the page still trusts the last answer.
    if (!errors.includes(orchestrator) && agents.some((a) => a.id === agentId))
      return { kind: "open" };
    if ([errors, older, absent].flat().includes(orchestrator))
      return { kind: "unchecked", reason: silence([orchestrator], catalog) };
    const access = accessTo(projects, catalog, projectId, orchestrator, {
      computer: computerOf(agentId),
    });
    if (access.kind !== "ready")
      return { kind: "unchecked", reason: access.reason };
    const waits = launch && !launch.listed && justLaunched(launch);
    return { kind: waits ? "starting" : "gone" };
  }

  return {
    owners,
    // Each with its teammate and its agent, also when only its launch has them.
    known,
    // Nothing links a conversation to a task or a pull request. The main folder can be
    // on the branch of another agent, and a title can name anything.
    mark<T extends Pick<Agent, "id" | "reusable">>(
      agents: T[],
      catalog: Catalog,
    ): T[] {
      const known = owners(catalog);
      return agents.map((agent) =>
        known.has(agent.id)
          ? { ...agent, ...unlinked, chat: known.get(agent.id) }
          : agent,
      );
    },
    shown: (catalog: Catalog, visible: Pick<DuckyProject, "id">[]): Chat[] =>
      known()
        .filter((c) => visible.some((p) => p.id === c.projectId))
        .map((chat) => ({ ...chat, state: stateOf(chat, catalog) })),
  };
}

export type Chats = ReturnType<typeof createChats>;

const changed = "This conversation changed. Refresh the page, then try again.";

// Starts, links or unlinks one conversation of a project. It never touches the earlier
// one in its tool.
export const changeChat = (ducky: Context, request: ChatRequest) =>
  alone("chat:" + request.projectId, async (): Promise<Answer> => {
    const { chats, knownChats, projects } = ducky;
    const { id, projectId } = request;
    const known = knownChats();
    const current = known.find((c) => c.id === id);
    if (request.type === "unlink") {
      if (current?.projectId === projectId) chats.remove(id);
      return ok();
    }
    if (request.type === "name") return useName(ducky, request);
    if (request.type === "ask") return askChat(ducky, request);
    const { type, replaces } = request;
    const botId = type === "start" ? request.bot.id : request.botId;
    if (current) {
      if (
        type === "link" &&
        current.projectId === projectId &&
        current.agentId === request.agentId &&
        current.botId === botId
      )
        return ok();
      const launch =
        type === "start" && projects.previous(id, digestOf(request));
      return launch
        ? ok({ assignment: launch })
        : refuse(409, "This request ID was already used.");
    }
    const placeOf = (bot?: string) =>
      known.find((c) => c.projectId === projectId && c.botId === bot)?.id;
    const place = placeOf(botId);
    // The one without a teammate can give its place to a teammate that has none.
    if (replaces !== place && (place || replaces !== placeOf(undefined)))
      return refuse(409, changed);
    return type === "start" ? start(ducky, request) : link(ducky, request);
  });

// One name at a time, so that the last one of a teammate stays.
const naming = <T>(work: () => Promise<T>) => alone("chat names", work);

const toolOf = ({ services }: Context, id: OrchestratorId) =>
  services.orchestrators.find((o) => o.id === id)!;

const useName = (
  ducky: Context,
  { id, projectId }: Extract<ChatRequest, { type: "name" }>,
) =>
  naming(async () => {
    const { bots, directory, knownChats, projects } = ducky;
    const catalog = await directory();
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project) return project;
    const chat = knownChats().find(
      (c) => c.id === id && c.projectId === projectId,
    );
    if (!chat?.agentId) return refuse(409, changed);
    const teammate = botsOf(bots.list(), project.sourceId).find(
      (b) => b.id === chat.botId && talkOf(b),
    );
    if (!teammate)
      return refuse(
        409,
        "This conversation has no teammate any more, so its name stays. Refresh the page.",
      );
    const agent = catalog.agents.find((a) => a.id === chat.agentId);
    if (!agent) return notListed(catalog, agentGone);
    const name = chatName(teammate);
    if (isNamed(agent, name)) return ok();
    const tool = orchestratorNames[agent.orchestrator];
    return toolOf(ducky, agent.orchestrator)
      .rename(agent.id, name)
      .then(
        () => ok(),
        () =>
          refuse(
            502,
            `${tool} did not confirm the new name. Try again. If it still fails, update ${tool}, or change the name there.`,
          ),
      );
  });

// Gives the conversations of these teammates their new name, unless they have another
// one than `earlier` says. A failure only leaves the button that does it.
export const renameChats = (ducky: Context, earlier: Bot[], saved: Bot[]) =>
  naming(async () => {
    const names = new Map(
      saved.flatMap((bot) => {
        const old = earlier.find((b) => b.id === bot.id);
        return old && talkOf(bot) && chatName(old) !== chatName(bot)
          ? [[bot.id, { old: old.name, name: chatName(bot) }] as const]
          : [];
      }),
    );
    const chats = ducky
      .knownChats()
      .filter((c) => c.agentId && names.has(c.botId ?? ""));
    if (!chats.length) return;
    const { agents } = await ducky.directory();
    await inBatches(chats, async ({ agentId, botId }) => {
      const agent = agents.find((a) => a.id === agentId);
      const { old, name } = names.get(botId!)!;
      if (agent && isNamed(agent, old))
        await toolOf(ducky, agent.orchestrator)
          .rename(agent.id, name)
          .catch(() => {});
    });
  }).catch(() => {});

const digestOf = (request: ChatStart | ChatAsk) =>
  createHash("sha256").update(JSON.stringify(request)).digest("hex");

// What the owner wrote, as `said` keeps it.
const saidIn = ({ instructions }: ChatStart | ChatAsk) =>
  instructions.trim() ? hashOf(instructions.trim()) : undefined;

const notSent = " Ducky sent nothing.";

// It can read each task there, as information only.
const aboutProject = { none: "a conversation about the project" };

// Writes to the conversation of a teammate, with the rules as they are now. Its record is a
// launch with `existingAgentId`, as for every message to an agent.
async function askChat(ducky: Context, request: ChatAsk): Promise<Answer> {
  const { bots, directory, knownChats, projects, services } = ducky;
  const { id, projectId, prompt } = request;
  const digest = digestOf(request);
  const previous = projects.previous(id, digest);
  if (previous) return ok({ assignment: previous });
  if (previous === null)
    return refuse(409, "This request ID was already used.");
  const askedAt = new Date().toISOString();
  const said = saidIn(request);
  // Everything that can change while the message waits for its turn.
  const find = async () => {
    const catalog = await directory();
    const chat = knownChats().find(
      (c) => c.id === request.chat && c.projectId === projectId,
    );
    // It stays on its computer when the project runs on another one.
    const computer = computerOf(chat?.agentId ?? "");
    const project = findLinked(projects, catalog, projectId, "act", {
      computer,
    });
    if ("status" in project) return project;
    const teammate = botsOf(bots.list(), project.sourceId).find(
      (b) => b.id === chat?.botId && talkOf(b) === chatJob,
    );
    if (!chat?.agentId || !teammate) return refuse(409, changed);
    const { agentId, orchestrator } = chat;
    if (!usesTool(project, orchestrator))
      return refuse(409, toolOff(orchestrator, project));
    const hidden = hiddenIn(projects, catalog, {
      ...{ computer, projectId, orchestrator },
    });
    if (hidden) return refuse(409, hidden.reason + notSent);
    const agent = catalog.agents.find((a) => a.id === agentId);
    if (!agent) return notListed(catalog, agentGone);
    const createsIssues = canCreateIssues(project, teammate);
    const now = { bot: teammate, instructions: request.instructions };
    if (chatMessage(project, now, createsIssues) !== prompt)
      return refuse(
        409,
        "The message would now be different." + notSent + " Check it again.",
      );
    const tool = orchestratorNames[orchestrator];
    const others = projects
      .assignments(projectId)
      .filter(
        (a) =>
          a.requestId !== id &&
          (a.agentId === agentId || a.existingAgentId === agentId),
      );
    if (others.some((a) => a.said === said))
      return refuse(
        409,
        `Ducky already sent these words to this conversation. Read it in ${tool}. If they are not there, write them there.`,
      );
    const busy = notNow(agent);
    if (busy) return refuse(409, busy + notSent);
    if (others.some((a) => a.previousUpdate === agent.updatedAt))
      return refuse(
        409,
        `This teammate has not started on the last message yet. Look in ${tool}.` +
          notSent,
      );
    const known = providerOf(agent);
    if (!agent.hears || !known)
      return refuse(
        409,
        `${tool} cannot send a message to this conversation. Write your idea there.` +
          notSent,
      );
    return { agent, project, provider: known, teammate };
  };
  const found = await find();
  if ("status" in found) return found;
  const { agent, project, teammate } = found;
  // As at a start, and read before the reservation, so that a failure leaves none.
  const names = await services.compassNames?.(project);
  const complete = [
    prompt,
    ...(names ? [compassNames(names, { profile: chatJob })] : []),
  ];
  const account = agent.account ?? projects.agentAccount(agent.id);
  const record: Assignment = {
    ...{ requestId: id, projectId, botId: teammate.id, profile: chatJob },
    computer: computerOf(agent.id),
    ...{ orchestrator: agent.orchestrator, provider: found.provider },
    ...{ existingAgentId: agent.id, previousUpdate: agent.updatedAt },
    ...{ askedAt, createdAt: new Date().toISOString(), account, said },
    status: "uncertain",
  };
  if (!projects.reserve(record, digest)) return refuse(409, changed);
  try {
    const { account: used } = await toolOf(ducky, agent.orchestrator).send(
      { ...agent, account },
      complete.filter(Boolean).join("\n"),
      async () => {
        const now = await find();
        if ("status" in now) throw new NotStarted(errorIn(now));
        if (now.agent.updatedAt !== agent.updatedAt)
          throw new NotStarted(
            "This teammate did something while your message waited." + notSent,
          );
      },
      aboutProject,
    );
    const assignment: Assignment = { ...record, status: "started" };
    projects.confirm(assignment);
    projects.rememberAccount(agent.id, used);
    return ok({ assignment });
  } catch (error) {
    if (!(error instanceof NotStarted)) return ok({ assignment: record });
    projects.release(id);
    throw error;
  }
}

async function link(
  { bots, chatOwners, chats, directory, knownChats, projects }: Context,
  request: Extract<ChatRequest, { type: "link" }>,
) {
  const { id, projectId, agentId, botId = null, replaces } = request;
  const catalog = await directory();
  const project = findLinked(projects, catalog, projectId);
  if ("status" in project) return project;
  if (bots.list().some((b) => b.id === botId && talkOf(b) === leadJob))
    return refuse(
      409,
      "Only a conversation that Ducky starts can lead the work, because it gets a key of its own. Start a new one.",
    );
  const talks = botsOf(bots.list(), project.sourceId).some(
    (b) => b.id === botId && talkOf(b) === chatJob,
  );
  if (botId && !talks)
    return refuse(
      409,
      "This teammate cannot talk about this project any more. Choose another one.",
    );
  const agent = catalog.agents.find((a) => a.id === agentId);
  if (!agent) return notListed(catalog, agentGone);
  if (!rootsOf(projects, project).includes(agent.workspace.id))
    return refuse(
      409,
      "This conversation is not in the main folder of this project. Choose another one.",
    );
  const holders = knownChats().filter(
    (c) => c.agentId === agentId && c.id !== replaces,
  );
  if (holders.some((c) => c.projectId === projectId))
    return refuse(
      409,
      "This is already another conversation of this project. Unlink it first, or choose another one.",
    );
  // Another project can have linked it since the catalog was read.
  if ((chatOwners(catalog).get(agentId) ?? projectId) !== projectId)
    return refuse(
      409,
      "This is the conversation of another project. Unlink it there first.",
    );
  // Left are those of projects without a page. An agent has one project.
  for (const holder of holders) chats.remove(holder.id);
  const { orchestrator } = agent;
  chats.save({ id, projectId, botId, orchestrator, agentId }, replaces);
  return ok();
}

async function start(ducky: Context, request: ChatStart): Promise<Answer> {
  const { bots, chats, directory, projects, roadmaps, services } = ducky;
  const askedAt = new Date().toISOString();
  const { id, projectId, bot, model, reasoning, prompt } = request;
  const tool = request.orchestrator;
  const catalog = await directory();
  const project = findLinked(projects, catalog, projectId);
  if ("status" in project) return project;
  if (!usesTool(project, tool)) return refuse(409, toolOff(tool, project));
  const { computer, root, sourceId } = {
    ...project,
    ...runsOn(projects, project),
  };
  const there = { ...request, computer };
  const unready =
    notSetUp(services, tool, computer) ??
    (await services.checks?.problem(computer, {
      ...{ code: hasCode(project), folder: root, tool },
    }));
  if (unready) return refuse(409, unready);
  const known = bots.list();
  const teammate = known.find((b) => b.id === bot.id)!;
  const profile = talkOf(teammate) ?? chatJob;
  const changedBot = botProblem({ bot, profile }, sourceId, known);
  if (changedBot) return refuse(409, changedBot);
  const leads = profile === leadJob;
  if (leads && !hasList(project)) return refuse(409, noPlans);
  if (
    leads &&
    ducky
      .knownChats()
      .some(
        (c) =>
          c.projectId === projectId &&
          c.id !== request.replaces &&
          projects.assignment(c.id)?.profile === leadJob,
      )
  )
    return refuse(
      409,
      "This project already has a conversation that leads its work. Unlink it first.",
    );
  const createsIssues = canCreateIssues(project, teammate);
  if (chatPrompt(project, request, createsIssues, profile) !== prompt)
    return refuse(
      409,
      "The prompt would now be different. Open the form again, then check it.",
    );
  const orchestrator = services.orchestrators.find((o) => o.id === tool);
  const source = catalog.sources.find((s) => s.project.id === root);
  const ref = source && sourceRef(source, tool);
  if (!orchestrator || !ref) return refuse(409, unknownProject(tool, catalog));
  const hidden = hiddenIn(projects, catalog, {
    ...{ computer, projectId, orchestrator: tool },
  });
  if (hidden) return refuse(409, hidden.reason);
  const account = await chooseAccount(
    ...([services, orchestrator, projects, sourceId, there] as const),
    { bot: teammate.name },
  );
  if (typeof account !== "string") return account;
  const lacks = await lacksSkills(
    ...([services, { ...there, profile }, account] as const),
    { ...project, root },
  );
  if (lacks) return lacks;
  const problem = await validateModel(orchestrator, there, account);
  if (problem) return problem;
  if (!catalog.workspaces.get(root)?.handles[tool])
    // It can open the folder and still fail to answer. The next read tells.
    await orchestrator.openCheckout?.(ref).catch(() => {});
  // The main folder, and the agents there before the start. Neither they nor
  // uncommitted changes hold it back, because the conversation only reads.
  const find = async () => {
    const now = await directory();
    const linked = findLinked(projects, now, projectId, "act", { computer });
    if ("status" in linked)
      throw new NotStarted("Nothing was started. " + linked.body.error);
    const handle = now.workspaces.get(root)?.handles[tool];
    if (!handle)
      throw new NotStarted(
        "Nothing was started. " +
          (now.reasons[tool] ??
            `${orchestratorNames[tool]} does not list the main folder of this project. Open it there, then try again.`),
      );
    const agents = now.agents.filter((a) => a.workspace.id === root);
    return { handle, agents: agents.map((a) => a.id) };
  };
  const { handle, agents } = await find();
  const record: Assignment = {
    ...{ requestId: id, projectId, computer, botId: bot.id, profile },
    ...{ orchestrator: tool, provider: request.provider, model, reasoning },
    ...{ worktreeId: root, agentsBefore: agents, askedAt },
    said: saidIn(request),
    createdAt: new Date().toISOString(),
    status: "uncertain",
  };
  if (!projects.reserve(record, digestOf(request))) return refuse(409, changed);
  const earlier = chats.list().find((c) => c.id === request.replaces);
  chats.save(
    { id, projectId, botId: null, orchestrator: tool, agentId: null },
    request.replaces,
  );
  // Only the agent gets the key. The page shows the prompt without it.
  const key = leads ? newKey() : undefined;
  if (key) roadmaps.saveKey(id, hashOf(key));
  const name = chatName(teammate);
  const names = await services.compassNames?.(project);
  const complete = [
    key ? fillLead(prompt, ducky.address(), key) : prompt,
    ...(names ? [compassNames(names, { profile })] : []),
  ];
  starting.add(id);
  try {
    const { agentId, account: used } = await orchestrator.launchIn(
      handle,
      {
        ...{ requestId: id, provider: request.provider, account },
        ...{ model, reasoning },
        prompt: complete.filter(Boolean).join("\n"),
        name,
      },
      async () => {
        record.agentsBefore = (await find()).agents;
        // The wait does not count in the time that a tool has to list the agent.
        record.createdAt = new Date().toISOString();
        projects.confirm(record);
      },
      aboutProject,
    );
    const assignment: Assignment = {
      ...{ ...record, agentId, workspaceId: root },
      status: "started",
    };
    projects.confirm(assignment);
    projects.rememberAccount(agentId, used);
    await naming(async () => {
      // The owner can rename the teammate while the tool starts the agent.
      const now = chatName(bots.list().find((b) => b.id === bot.id)!);
      if (now !== name || !orchestrator.namesAtStart)
        await orchestrator.rename(agentId, now);
    }).catch(() => {});
    return ok({ assignment, accountChanged: used !== account || undefined });
  } catch (error) {
    services.tools?.learnFrom(there, error);
    if (error instanceof OpenedTerminal) {
      const opened = {
        ...{ ...record, workspaceId: root },
        terminal: true as const,
      };
      projects.confirm(opened);
      return ok({ assignment: opened });
    }
    if (!(error instanceof NotStarted)) return ok({ assignment: record });
    projects.release(id);
    roadmaps.removeKey(id);
    if (earlier) chats.save(earlier, id);
    else chats.remove(id);
    throw explained(services.tools, there, error);
  } finally {
    starting.delete(id);
  }
}
