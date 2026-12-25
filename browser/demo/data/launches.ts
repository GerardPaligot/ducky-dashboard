import { type Assignment } from "../../../shared/schema/launch.ts";
import { agents } from "./agents.ts";
import { bots } from "./bots.ts";
import { ago, commitId } from "./basics.ts";
import { asanaTasks, githubTasks } from "./tasks.ts";

// Where the agents of a comparison start.
export const comparedCommit = commitId("4c5d6e7");

const pair = { id: crypto.randomUUID(), commit: comparedCommit };

// Read once: the clock can move between two agents, and that would change their order.
const pairedAt = ago(60);

export const assignments: Assignment[] = [
  {
    requestId: crypto.randomUUID(),
    projectId: "browser",
    workspaceId: "review",
    taskId: asanaTasks[0].id,
    botId: bots[2].id,
    profile: "reviewer",
    orchestrator: "paseo",
    provider: "codex",
    agentId: "demo-review",
    createdAt: ago(40),
    status: "started",
  },
  ...(
    [
      ["demo-downloads-b", "claude", "downloads-b", bots[1].id],
      ["demo-4", "codex", "downloads", bots[0].id],
    ] as const
  ).map(([agentId, provider, workspaceId, botId]) => ({
    requestId: crypto.randomUUID(),
    projectId: "browser",
    workspaceId,
    taskId: asanaTasks[4].id,
    botId,
    profile: "auto" as const,
    orchestrator: "paseo" as const,
    provider,
    model: "demo-" + provider,
    agentId,
    createdAt: pairedAt,
    status: "started" as const,
    comparison: pair,
    instructions: "",
    includeRelated: false,
  })),
  {
    requestId: crypto.randomUUID(),
    projectId: "notes",
    workspaceId: "sync",
    taskId: githubTasks[0].id,
    profile: "auto",
    orchestrator: "paseo",
    provider: "claude",
    agentId: "demo-sync",
    createdAt: ago(80),
    status: "started",
  },
  {
    requestId: crypto.randomUUID(),
    projectId: "notes",
    workspaceId: "offline",
    taskId: githubTasks[1].id,
    profile: "auto",
    orchestrator: "paseo",
    provider: "claude",
    agentId: "demo-offline",
    createdAt: ago(170),
    status: "started",
  },
  {
    requestId: crypto.randomUUID(),
    projectId: "notes",
    workspaceId: "find",
    taskId: githubTasks[4].id,
    profile: "auto",
    orchestrator: "paseo",
    provider: "claude",
    agentId: "demo-find",
    createdAt: ago(190),
    status: "started",
  },
  ...agents
    .filter((a) => a.taskId === githubTasks[5].id)
    .map((a): Assignment => ({
      requestId: crypto.randomUUID(),
      projectId: "notes",
      workspaceId: a.workspace!.id,
      taskId: a.taskId,
      profile: "auto",
      orchestrator: a.orchestrator,
      provider: "codex",
      agentId: a.id,
      createdAt: ago(200),
      status: "started",
    })),
];
