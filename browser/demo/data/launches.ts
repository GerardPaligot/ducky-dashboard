import { agentName } from "../../../shared/names.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { bots } from "./bots.ts";
import { ago } from "./basics.ts";
import { asanaTasks, githubTasks, tasks } from "./tasks.ts";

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
      ["demo-downloads-b", "orca", "antigravity", "downloads-b", bots[1].id],
      ["demo-4", "paseo", "codex", "downloads", bots[0].id],
    ] as const
  ).map(([agentId, orchestrator, provider, workspaceId, botId]) => ({
    requestId: crypto.randomUUID(),
    projectId: "browser",
    workspaceId,
    taskId: asanaTasks[4].id,
    botId,
    profile: "auto" as const,
    orchestrator,
    provider,
    model: "demo-" + provider,
    agentId,
    createdAt: ago(60),
    status: "started" as const,
  })),
  {
    requestId: crypto.randomUUID(),
    projectId: "browser",
    workspaceId: "downloads-security",
    taskId: asanaTasks[4].id,
    botId: bots.find((b) => b.kind === "guardian")!.id,
    profile: "security-reviewer",
    orchestrator: "paseo",
    provider: "claude",
    prNumber: 8427,
    agentId: "demo-guardian",
    createdAt: ago(34),
    status: "started",
  },
  {
    requestId: crypto.randomUUID(),
    projectId: "browser",
    workspaceId: "downloads-interface",
    taskId: asanaTasks[4].id,
    botId: bots.find((b) => b.kind === "designer")!.id,
    profile: "interface-reviewer",
    orchestrator: "paseo",
    provider: "claude",
    prNumber: 8427,
    agentId: "demo-designer",
    createdAt: ago(33),
    status: "started",
  },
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
  ...[
    "highlight",
    "ranking",
    "words",
    "index",
    "accents",
    "query",
    "archive",
  ].map((name): Assignment => ({
    requestId: crypto.randomUUID(),
    projectId: "notes",
    workspaceId: "search-" + name,
    taskId: githubTasks[5].id,
    profile: "auto",
    orchestrator: "paseo",
    provider: "codex",
    agentId: "demo-search-" + name,
    createdAt: ago(200),
    status: "started",
  })),
];

// The name of an agent that Ducky started.
export function nameOf(agentId: string) {
  const start = assignments.find((a) => a.agentId === agentId)!;
  return agentName({
    ...start,
    title: tasks.find((t) => t.id === start.taskId)?.title,
    bot: bots.find((b) => b.id === start.botId),
  });
}
