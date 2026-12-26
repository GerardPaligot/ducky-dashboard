import { botProblem } from "../../../shared/bots.ts";
import { canCreateIssues, chatJob, chatPrompt } from "../../../shared/chat.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import {
  type Chat,
  type ChatRequest,
  type ChatStart,
} from "../../../shared/schema/chats.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { profileOf } from "../../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../../shared/schema/projects.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { saved } from "../data/chats.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, changed, read } from "../state.ts";
import { projectOf } from "./projects.ts";

// The conversation of each project, by the ID of the project.
const current = new Map(saved);

// Marks the conversations, so that they are about no task.
export function withChats(data: Snapshot): Snapshot {
  const ofAgent = new Map([...current].map(([id, c]) => [c.agentId, id]));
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
    chats: [...current].map(([projectId, { id, orchestrator, agentId }]) => ({
      ...{ id, projectId, orchestrator },
      state: stateOf(agentId, data.errors[orchestrator], data.agents),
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

function start(request: ChatStart, project: DuckyProject) {
  const { id, bot, orchestrator, provider, model, reasoning } = request;
  const { bots = [] } = read();
  const problem = botProblem({ bot, profile: chatJob }, project.sourceId, bots);
  if (problem) throw new Refusal(409, problem);
  const allowed = canCreateIssues(
    project,
    bots.find((b) => b.id === bot.id),
  );
  if (request.prompt !== chatPrompt(project, request, allowed))
    throw new Refusal(409, "The prompt changed. Check it, then start again.");
  const agent: Agent = {
    id: "demo-" + id,
    orchestrator,
    canStop: orchestrator === "paseo",
    canOpen: orchestrator === "orca",
    launchId: id,
    title: request.instructions.trim() || profileOf(chatJob).job,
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
    profile: chatJob,
    worktreeId: project.sourceId,
    agentId: agent.id,
    createdAt: agent.updatedAt,
    status: "started",
  };
  current.set(project.id, { id, orchestrator, agentId: agent.id });
  change((old) => ({
    ...old,
    agents: [agent, ...old.agents],
    assignments: [assignment, ...(old.assignments ?? [])],
  }));
}

function link(id: string, agentId: string, project: DuckyProject) {
  const agent = read().agents.find((a) => a.id === agentId);
  if (agent?.workspace?.id !== project.sourceId)
    throw new Refusal(
      409,
      "This conversation is not in the main folder of the project any more.",
    );
  if ([...current.values()].some((c) => c.agentId === agentId))
    throw new Refusal(409, "This conversation is already a project chat.");
  current.set(project.id, { id, orchestrator: agent.orchestrator, agentId });
}

export const chats: Route[] = [
  {
    method: "POST",
    path: "/api/chats",
    answer({ value }: Call<ChatRequest>) {
      const project = projectOf(value.projectId);
      const now = current.get(project.id);
      if (value.type === "unlink") {
        if (now?.id === value.id) current.delete(project.id);
      } else if (now?.id !== value.id) {
        if (now?.id !== value.replaces)
          throw new Refusal(
            409,
            "This project has another conversation now. Close this form, then check it.",
          );
        if (value.type === "start") start(value, project);
        else link(value.id, value.agentId, project);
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
