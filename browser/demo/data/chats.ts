import { chatName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type OrchestratorId } from "../../../shared/schema/tools.ts";
import { ago } from "./basics.ts";
import { assistant, planner } from "./bots.ts";
import { work } from "./folders.ts";
import { android } from "./projects.ts";
import { conversations } from "./roadmaps.ts";

// What Ducky stores for a conversation of a project.
export interface SavedChat {
  id: string;
  projectId: string;
  botId?: string;
  orchestrator: OrchestratorId;
  agentId: string;
}

// The conversations in the main folder of two projects. Those of Android are linked to
// Browser, and those of Notes to nothing. One has another name than its teammate.
export const agents = (
  [
    ["demo-chat", "orca", android, "Plan the next release", 190],
    ["demo-assistant", "orca", android, chatName(assistant), 75],
    ["demo-ideas", "paseo", work + "/notes", "Ideas for shared notes", 260],
    ["demo-formats", "paseo", work + "/notes", "Compare file formats", 2900],
  ] as const
).map(([id, orchestrator, folder, title, minutes]): Agent => ({
  id,
  orchestrator,
  canStop: orchestrator === "paseo",
  canOpen: orchestrator === "orca",
  title,
  workspace: { id: folder, name: "Main checkout" },
  provider: "claude",
  account: orchestrator === "paseo" ? "claude" : "system",
  status: "idle",
  updatedAt: ago(minutes),
}));

// Notes has none. The one of Recipes has no teammate, and was deleted in Paseo.
export const saved: SavedChat[] = [
  ...(
    [
      ["browser", assistant.id, "orca", "demo-assistant"],
      ["browser", planner.id, "orca", "demo-chat"],
      ["recipes", undefined, "paseo", "demo-deleted"],
    ] as const
  ).map(([projectId, botId, orchestrator, agentId]) => ({
    id: crypto.randomUUID(),
    ...{ projectId, botId, orchestrator, agentId },
  })),
  ...conversations,
];
