import { createHash } from "node:crypto";
import { botProblem } from "../shared/bots.ts";
import { canCreateIssues, chatJob, chatPrompt } from "../shared/chat.ts";
import { justLaunched } from "../shared/launch.ts";
import { type Agent } from "../shared/schema/agents.ts";
import {
  type Chat,
  type ChatRequest,
  type ChatStart,
} from "../shared/schema/chats.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Context } from "./context.ts";
import { chooseAccount, validateModel } from "./launch.ts";
import { accessTo, findLinked, hiddenIn, linkedProjects } from "./linked.ts";
import { agentGone, notListed, silence, unknownProject } from "./messages.ts";
import { NotStarted, sourceRef, type Catalog } from "./orchestrators/index.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type SavedChat } from "./storage/chats.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

// The starts that a tool has not answered yet.
const starting = new Set<string>();

// Tells which agent is the conversation of which project.
export function createChats({
  chats,
  projects,
}: Pick<Stores, "chats" | "projects">) {
  const agentOf = ({ id, agentId }: SavedChat) =>
    agentId ?? projects.assignment(id)?.agentId;

  // The project of each agent that is a conversation. A project without a page has no
  // button, so its conversation is an agent like the others until the page is back.
  function owners(catalog: Catalog) {
    const saved = chats.list();
    if (!saved.length) return new Map<string, string>();
    const shown = new Set(
      linkedProjects(projects, catalog).shown.map((p) => p.id),
    );
    return new Map(
      saved.flatMap((chat) => {
        const agent = shown.has(chat.projectId) && agentOf(chat);
        return agent ? [[agent, chat.projectId] as const] : [];
      }),
    );
  }

  function stateOf(saved: SavedChat, catalog: Catalog): Chat["state"] {
    const { id, projectId, orchestrator } = saved;
    const launch = projects.assignment(id);
    const agent = agentOf(saved);
    if (!agent) return { kind: starting.has(id) ? "starting" : "unconfirmed" };
    const { agents, errors, older, absent } = catalog;
    // After one failure, the page still trusts the last answer.
    if (!errors.includes(orchestrator) && agents.some((a) => a.id === agent))
      return { kind: "open" };
    if ([errors, older, absent].flat().includes(orchestrator))
      return { kind: "unchecked", reason: silence([orchestrator], catalog) };
    const access = accessTo(projects, catalog, projectId, orchestrator);
    if (access.kind !== "ready")
      return { kind: "unchecked", reason: access.reason };
    const waits = launch && !launch.listed && justLaunched(launch);
    return { kind: waits ? "starting" : "gone" };
  }

  return {
    owners,
    // Another project takes it, so it is not the conversation of an earlier one.
    release(agentId: string) {
      for (const chat of chats.list())
        if (agentOf(chat) === agentId) chats.remove(chat.projectId);
    },
    // Nothing links a conversation to a task or a pull request. The main folder can be
    // on the branch of another agent, and a title can name anything.
    mark<T extends Pick<Agent, "id" | "reusable">>(
      agents: T[],
      catalog: Catalog,
    ): T[] {
      const known = owners(catalog);
      return agents.map((agent) =>
        known.has(agent.id)
          ? {
              ...agent,
              chat: known.get(agent.id),
              reusable: false,
              ...{ launchId: undefined, taskId: undefined },
              ...{ prNumber: undefined, prVia: undefined },
              ...{ prRepository: undefined, branchRepository: undefined },
            }
          : agent,
      );
    },
    shown: (catalog: Catalog, visible: Pick<DuckyProject, "id">[]): Chat[] =>
      chats
        .list()
        .filter((c) => visible.some((p) => p.id === c.projectId))
        .map((saved) => ({ ...saved, state: stateOf(saved, catalog) })),
  };
}

export type Chats = ReturnType<typeof createChats>;

const changed =
  "The conversation of this project changed. Refresh the page, then try again.";

// Starts, links or unlinks the conversation of a project. It never touches the earlier
// one in its tool.
export const changeChat = (ducky: Context, request: ChatRequest) =>
  alone("chat:" + request.projectId, async (): Promise<Answer> => {
    const { chats, projects } = ducky;
    const { id, projectId } = request;
    const current = chats.get(projectId);
    if (request.type === "unlink") {
      if (current?.id === id) chats.remove(projectId);
      return ok();
    }
    if (current?.id === id) {
      if (request.type === "link" && request.agentId === current.agentId)
        return ok();
      const launch =
        request.type === "start" && projects.previous(id, digestOf(request));
      return launch
        ? ok({ assignment: launch })
        : refuse(409, "This request ID was already used.");
    }
    if (current?.id !== request.replaces) return refuse(409, changed);
    return request.type === "start"
      ? start(ducky, request, current)
      : link(ducky, request);
  });

const digestOf = (request: ChatStart) =>
  createHash("sha256").update(JSON.stringify(request)).digest("hex");

async function link(
  { chatOwners, chats, directory, projects, releaseChat }: Context,
  { id, projectId, agentId }: Extract<ChatRequest, { type: "link" }>,
) {
  const catalog = await directory();
  const project = findLinked(projects, catalog, projectId);
  if ("status" in project) return project;
  const agent = catalog.agents.find((a) => a.id === agentId);
  if (!agent) return notListed(catalog, agentGone);
  if (agent.workspace.id !== project.sourceId)
    return refuse(
      409,
      "This conversation is not in the main folder of this project. Choose another one.",
    );
  // Another project can have linked it since the catalog was read.
  if ((chatOwners(catalog).get(agentId) ?? projectId) !== projectId)
    return refuse(
      409,
      "This is the conversation of another project. Unlink it there first.",
    );
  releaseChat(agentId);
  chats.save({ id, projectId, orchestrator: agent.orchestrator, agentId });
  return ok();
}

async function start(
  { bots, chats, directory, projects, services }: Context,
  request: ChatStart,
  earlier?: SavedChat,
): Promise<Answer> {
  const askedAt = new Date().toISOString();
  const { id, projectId, bot, provider, model, reasoning, prompt } = request;
  const tool = request.orchestrator;
  const catalog = await directory();
  const project = findLinked(projects, catalog, projectId);
  if ("status" in project) return project;
  const { sourceId } = project;
  const known = bots.list();
  const changedBot = botProblem({ bot, profile: chatJob }, sourceId, known);
  if (changedBot) return refuse(409, changedBot);
  const createsIssues = canCreateIssues(
    project,
    known.find((b) => b.id === bot.id),
  );
  if (chatPrompt(project, request, createsIssues) !== prompt)
    return refuse(
      409,
      "The prompt would now be different. Open the form again, then check it.",
    );
  const orchestrator = services.orchestrators.find((o) => o.id === tool);
  const source = catalog.sources.find((s) => s.project.id === sourceId);
  const ref = source && sourceRef(source, tool);
  if (!orchestrator || !ref) return refuse(409, unknownProject(tool, catalog));
  const hidden = hiddenIn(projects, catalog, { projectId, orchestrator: tool });
  if (hidden) return refuse(409, hidden.reason);
  const account = await chooseAccount(
    ...[orchestrator, projects, sourceId, request],
  );
  if (typeof account !== "string") return account;
  const problem = await validateModel(orchestrator, request, account);
  if (problem) return problem;
  if (!catalog.workspaces.get(sourceId)?.handles[tool])
    // It can open the folder and still fail to answer. The next read tells.
    await orchestrator.openCheckout?.(ref).catch(() => {});
  // The main folder, and the agents there before the start. Neither they nor
  // uncommitted changes hold it back, because the conversation only reads.
  const find = async () => {
    const now = await directory();
    const linked = findLinked(projects, now, projectId);
    if ("status" in linked)
      throw new NotStarted("Nothing was started. " + linked.body.error);
    const handle = now.workspaces.get(sourceId)?.handles[tool];
    if (!handle)
      throw new NotStarted(
        "Nothing was started. " +
          (now.reasons[tool] ??
            `${orchestratorNames[tool]} does not list the main folder of this project. Open it there, then try again.`),
      );
    const agents = now.agents.filter((a) => a.workspace.id === sourceId);
    return { handle, agents: agents.map((a) => a.id) };
  };
  const { handle, agents } = await find();
  const record: Assignment = {
    ...{ requestId: id, projectId, botId: bot.id, profile: chatJob },
    ...{ orchestrator: tool, provider, model, reasoning },
    ...{ worktreeId: sourceId, agentsBefore: agents, askedAt },
    createdAt: new Date().toISOString(),
    status: "uncertain",
  };
  if (!projects.reserve(record, digestOf(request))) return refuse(409, changed);
  chats.save({ id, projectId, orchestrator: tool, agentId: null });
  starting.add(id);
  try {
    const { agentId, account: used } = await orchestrator.launchIn(
      handle,
      {
        ...{ requestId: id, provider, account, model, reasoning, prompt },
        title: "Project chat · " + project.name,
      },
      async () => {
        record.agentsBefore = (await find()).agents;
        // The wait does not count in the time that a tool has to list the agent.
        record.createdAt = new Date().toISOString();
        projects.confirm(record);
      },
    );
    const assignment: Assignment = {
      ...{ ...record, agentId, workspaceId: sourceId },
      status: "started",
    };
    projects.confirm(assignment);
    projects.rememberAccount(agentId, used);
    return ok({ assignment, accountChanged: used !== account || undefined });
  } catch (error) {
    if (!(error instanceof NotStarted)) return ok({ assignment: record });
    projects.release(id);
    if (earlier) chats.save(earlier);
    else chats.remove(projectId);
    throw error;
  } finally {
    starting.delete(id);
  }
}
