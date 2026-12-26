import { type Agent } from "../../../shared/schema/agents.ts";
import { type OrchestratorId } from "../../../shared/schema/tools.ts";
import { ago } from "./basics.ts";
import { work } from "./folders.ts";
import { android } from "./projects.ts";

// What Ducky stores for the conversation of a project.
export interface SavedChat {
  id: string;
  orchestrator: OrchestratorId;
  agentId: string;
}

// The conversations in the main folder of two projects. The one of Android is the
// project chat of Browser, and those of Notes are not linked.
export const agents = (
  [
    ["demo-chat", "orca", android, "Plan the next release", 190],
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

// Notes has none. The one of Recipes was deleted in Paseo.
export const saved: [string, SavedChat][] = [
  [
    "browser",
    { id: crypto.randomUUID(), orchestrator: "orca", agentId: "demo-chat" },
  ],
  [
    "recipes",
    { id: crypto.randomUUID(), orchestrator: "paseo", agentId: "demo-deleted" },
  ],
];
