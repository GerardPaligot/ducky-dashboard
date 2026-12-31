import { type Facts } from "../../shared/follow-sync.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { toolsOf } from "./work.ts";

// Why a bot waits, unless the project has its tool. The server says the same.
export function lacksTool(
  { name, settings: { orchestrator } }: Bot,
  tools: OrchestratorId[],
) {
  const tool = orchestratorNames[orchestrator];
  return tools.includes(orchestrator)
    ? undefined
    : {
        why: `${name} uses ${tool}, which does not have this project. Add the project to ${tool}, or choose another tool for ${name}.`,
      };
}

// What the page knows about the projects. Only the server knows the accounts and the
// models, and if a tool answers.
export function factsOf(data: Snapshot): Facts {
  const sourceOf = (id: string) => data.sources?.find((s) => s.id === id);
  return {
    isHere: (id) => !!sourceOf(id),
    nameOf: (id) => sourceOf(id)?.name ?? id,
    repositoryOf: (id) => sourceOf(id)?.repository,
    unusable(sourceId, bot, held) {
      if (held) return { why: held };
      return data.errors[bot.settings.orchestrator]
        ? undefined
        : lacksTool(bot, toolsOf(data, sourceId));
    },
  };
}

// A folder, with its projects when it has several.
export function folderName(data: Snapshot, sourceId: string) {
  const name = factsOf(data).nameOf(sourceId);
  const own = (data.projects ?? []).filter((p) => p.sourceId === sourceId);
  return own.length > 1
    ? `${name} (${own.map((p) => p.name).join(", ")})`
    : name;
}
