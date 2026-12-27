import { botProblem, botsOf } from "../../../shared/bots.ts";
import {
  canCreateIssues,
  chatJob,
  chatJobs,
  chatPrompt,
  leadJob,
} from "../../../shared/chat.ts";
import { chatName, isNamed } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import {
  type Chat,
  type ChatRequest,
  type ChatStart,
} from "../../../shared/schema/chats.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type DuckyProject } from "../../../shared/schema/projects.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { saved, type SavedChat } from "../data/chats.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, changed, read } from "../state.ts";
import { projectOf } from "./projects.ts";

let current = saved;

// Marks the conversations, so that they are about no task.
export function withChats(data: Snapshot): Snapshot {
  const ofAgent = new Map(current.map((c) => [c.agentId, c.projectId]));
  return {
    ...data,
    agents: data.agents.map((agent) => {
      const chat = ofAgent.get(agent.id);
      return chat
        ? {
            ...agent,
            chat,
            reusable: false,
            taskId: undefined,
            prNumber: undefined,
            prRepository: undefined,
            branchPRs: undefined,
          }
        : agent;
    }),
    chats: current.map((saved) => ({
      ...saved,
      state: stateOf(
        saved.agentId,
        data.errors[saved.orchestrator],
        data.agents,
      ),
    })),
  };
}

function stateOf(
  agentId: string,
  reason: string | undefined,
  agents: Agent[],
): Chat["state"] {
  if (agents.some((a) => a.id === agentId)) return { kind: "open" };
  return reason ? { kind: "unchecked", reason } : { kind: "gone" };
}

function start(request: ChatStart, project: DuckyProject): SavedChat {
  const { id, bot, orchestrator, provider, model, reasoning } = request;
  const { bots = [] } = read();
  const teammate = bots.find((b) => b.id === bot.id)!;
  const job = teammate?.job ?? chatJob;
  const problem = chatJobs.includes(job)
    ? botProblem({ bot, profile: job }, project.sourceId, bots)
    : "This bot has another job now. Choose it again.";
  if (problem) throw new Refusal(409, problem);
  if (
    job === leadJob &&
    current.some(
      (c) =>
        c.projectId === project.id &&
        c.botId !== bot.id &&
        bots.find((b) => b.id === c.botId)?.job === leadJob,
    )
  )
    throw new Refusal(
      409,
      "Another teammate leads the work of this project. Unlink its conversation first.",
    );
  const allowed = canCreateIssues(project, teammate);
  if (request.prompt !== chatPrompt(project, request, allowed, job))
    throw new Refusal(409, "The prompt changed. Check it, then start again.");
  const agent: Agent = {
    id: "demo-" + id,
    orchestrator,
    canStop: orchestrator === "paseo",
    canOpen: orchestrator === "orca",
    launchId: id,
    title: chatName(teammate),
    provider,
    account: request.account,
    status: "running",
    stage: "Starting",
    updatedAt: ago(0),
    workspace: { id: project.sourceId, name: "Main checkout" },
  };
  const assignment: Assignment = {
    ...{ orchestrator, provider, model, reasoning },
    requestId: id,
    projectId: project.id,
    botId: bot.id,
    profile: job,
    worktreeId: project.sourceId,
    agentId: agent.id,
    createdAt: agent.updatedAt,
    status: "started",
  };
  change((old) => ({
    ...old,
    agents: [agent, ...old.agents],
    assignments: [assignment, ...(old.assignments ?? [])],
  }));
  const projectId = project.id;
  return { id, projectId, botId: bot.id, orchestrator, agentId: agent.id };
}

function link(
  { id, agentId, botId, replaces }: Extract<ChatRequest, { type: "link" }>,
  project: DuckyProject,
): SavedChat {
  const team = botsOf(read().bots, project.sourceId);
  if (botId && !team.some((b) => b.id === botId && b.job === chatJob))
    throw new Refusal(
      409,
      "This teammate cannot talk about this project any more. Choose another one.",
    );
  const agent = read().agents.find((a) => a.id === agentId);
  if (agent?.workspace?.id !== project.sourceId)
    throw new Refusal(
      409,
      "This conversation is not in the main folder of the project any more.",
    );
  if (current.some((c) => c.agentId === agentId && c.id !== replaces))
    throw new Refusal(
      409,
      "This is already another conversation. Unlink it first, or choose another one.",
    );
  const { orchestrator } = agent;
  return { id, projectId: project.id, botId, orchestrator, agentId };
}

// The conversation that a change replaces: the one of the same teammate, or the one
// that gets a teammate.
function replacedBy(value: Exclude<ChatRequest, { type: "unlink" | "name" }>) {
  const botId = value.type === "start" ? value.bot.id : value.botId;
  const here = current.filter((c) => c.projectId === value.projectId);
  const replaced =
    here.find((c) => c.botId === botId) ??
    here.find((c) => !c.botId && c.id === value.replaces);
  if (replaced?.id !== value.replaces)
    throw new Refusal(
      409,
      "This project has another conversation now. Close this form, then check it.",
    );
  return replaced;
}

const withName = (data: Snapshot, agentId: string, bot: Bot): Snapshot => ({
  ...data,
  agents: data.agents.map((a) =>
    a.id === agentId ? { ...a, title: chatName(bot) } : a,
  ),
});

function name({ id, projectId }: Extract<ChatRequest, { type: "name" }>) {
  const { agents, bots } = read();
  const chat = current.find((c) => c.id === id && c.projectId === projectId);
  const bot = bots?.find((b) => b.id === chat?.botId && !b.deleted);
  if (!chat || !bot || !agents.some((a) => a.id === chat.agentId))
    throw new Refusal(
      409,
      "This conversation changed. Close this panel, then check it.",
    );
  change((old) => withName(old, chat.agentId, bot));
}

// A conversation takes the new name of its teammate, only if it had the earlier one.
export const rename = (data: Snapshot, before: Bot[]) =>
  current.reduce((next, { agentId, botId }) => {
    const earlier = before.find((b) => b.id === botId);
    const bot = next.bots?.find(
      (b) => b.id === botId && chatJobs.includes(b.job),
    );
    const agent = next.agents.find((a) => a.id === agentId);
    return earlier && bot && agent && isNamed(agent, earlier.name)
      ? withName(next, agentId, bot)
      : next;
  }, data);

export const chats: Route[] = [
  {
    method: "POST",
    path: "/api/chats",
    answer({ value }: Call<ChatRequest>) {
      const project = projectOf(value.projectId);
      if (value.type === "unlink")
        current = current.filter((c) => c.id !== value.id);
      else if (value.type === "name") name(value);
      else if (!current.some((c) => c.id === value.id)) {
        const replaced = replacedBy(value);
        const next =
          value.type === "start" ? start(value, project) : link(value, project);
        current = [...current.filter((c) => c !== replaced), next];
      }
      changed();
      return value.type === "start"
        ? {
            assignment: read().assignments?.find(
              (a) => a.requestId === value.id,
            ),
          }
        : undefined;
    },
  },
];
