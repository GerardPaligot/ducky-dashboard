import { chiefOf, noChief } from "../../../shared/blocked.ts";
import { botsOf } from "../../../shared/bots.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import {
  type ShownTalk,
  type TalkStart,
} from "../../../shared/schema/talks.ts";
import { talkJob } from "../../../shared/talks.ts";
import { workflowOf } from "../../../shared/workflows-bots.ts";
import { ago } from "../data/basics.ts";
import { saved } from "../data/talks.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { withoutLinks } from "./chats.ts";
import { startAgent } from "./launch.ts";

let current = saved;

function stateOf(
  { agentId, orchestrator, work }: (typeof saved)[number],
  { agents, errors, workflows }: Snapshot,
): ShownTalk["state"] {
  if (workflows?.runs.find((r) => r.id === work)?.dismissed)
    return { kind: "over" };
  const agent = agents.find((a) => a.id === agentId);
  const reason = errors[orchestrator];
  if (!agent) return reason ? { kind: "unchecked", reason } : { kind: "gone" };
  return agent.status === "running"
    ? { kind: "working", for: "ducky" }
    : { kind: "open" };
}

// Marks the conversations, so that they never count as somebody who works on the task.
export function withTalks(data: Snapshot): Snapshot {
  const ofAgent = new Map(current.map((t) => [t.agentId, t]));
  return {
    ...data,
    agents: data.agents.map((agent) => {
      const talk = ofAgent.get(agent.id);
      return talk
        ? { ...agent, ...withoutLinks, chat: talk.projectId, talk: talk.work }
        : agent;
    }),
    talks: current.map((talk) => ({ ...talk, state: stateOf(talk, data) })),
  };
}

// Gives the agent that starts to read the task.
export function begin({ id, replaces, work }: TalkStart) {
  if (current.some((t) => t.id === id)) return;
  const { assignments, bots, designs, projects, workflows } = read();
  // The designer comes before the builder.
  const drawn = designs?.find((d) => d.builder.requestId === work);
  const code =
    assignments!.find((a) => a.requestId === work) ??
    assignments!.find((a) => a.requestId === drawn?.id);
  if (!code || workflows?.runs.find((r) => r.id === work)?.dismissed)
    throw new Refusal(409, "This task is over, or it has no agent.");
  const earlier = current.find((t) => t.work === work);
  if (earlier?.id !== replaces)
    throw new Refusal(
      409,
      "This conversation changed. Refresh the page, then try again.",
    );
  const { projectId, taskId, workspaceId } = code;
  const { sourceId } = projects!.find((p) => p.id === projectId)!;
  const { final } = workflowOf(workflows?.saved, sourceId);
  const chief = chiefOf(botsOf(bots, sourceId), sourceId, final);
  if (!chief) throw new Refusal(409, noChief);
  const agentId = "demo-" + id;
  current = [
    ...current.filter((t) => t !== earlier),
    {
      ...{ id, work, projectId, taskId, agentId, at: ago(0) },
      orchestrator: chief.settings.orchestrator,
      actions: earlier?.actions ?? [],
    },
  ];
  change((old) =>
    startAgent(old, {
      ...{ ...chief.settings, requestId: id, projectId, taskId },
      ...{ profile: talkJob, prompt: "", worktreeId: workspaceId },
      ...{ includeRelated: false, instructions: "" },
      bot: { id: chief.id, instructions: chief.instructions },
    }),
  );
  return agentId;
}

// It read the task, and waits.
export const wait = (agentId: string) =>
  change((old) => ({
    ...old,
    agents: old.agents.map((a) =>
      a.id === agentId
        ? { ...a, status: "idle", stage: undefined, updatedAt: ago(0) }
        : a,
    ),
  }));

function start(request: TalkStart) {
  const agentId = begin(request);
  if (agentId) setTimeout(wait, 4000, agentId);
}

export const talks: Route[] = [
  {
    method: "POST",
    path: "/api/talks",
    answer: ({ value }: Call<TalkStart>) => start(value),
  },
];
