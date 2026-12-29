import { sameChoice, sameModels } from "../shared/same-model.ts";
import { type ModelSettings } from "../shared/same-model.ts";
import { type Stores } from "./storage/index.ts";

// Compares the models that agents really used, from what Ducky started.
export function findSameModel({
  bots,
  costs,
  projects,
  workflows,
}: Pick<Stores, "bots" | "costs" | "projects" | "workflows">) {
  // Read once, and only when two choices differ.
  let launches: ReturnType<typeof projects.allAssignments> | undefined;
  const known: { settings: ModelSettings; model?: string }[] = [];
  function realOf(settings: ModelSettings) {
    const isLike = (other: ModelSettings) =>
      other.orchestrator === settings.orchestrator &&
      sameChoice(other, settings);
    const read = known.find((k) => isLike(k.settings));
    if (read) return read.model;
    launches ??= projects
      .allAssignments()
      .filter((a) => a.agentId && !a.existingAgentId)
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
    let model: string | undefined;
    for (const launch of launches) {
      if (isLike(launch)) model = costs.lastModel(launch.agentId!);
      if (model) break;
    }
    model ??= settings.model;
    known.push({ settings, model });
    return model;
  }
  return sameModels(bots.list(), workflows.list(), realOf);
}
