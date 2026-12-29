import { sameChoice, sameModels } from "../shared/same-model.ts";
import { type ModelSettings } from "../shared/same-model.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Stores } from "./storage/index.ts";

// Compares the models that agents really used, from what Ducky started.
export function findSameModel(
  { bots, costs, workflows }: Pick<Stores, "bots" | "costs" | "workflows">,
  // Every start, as the caller read them.
  assignments: Assignment[],
) {
  // Sorted once, and only when two choices differ.
  let launches: Assignment[] | undefined;
  const known: { settings: ModelSettings; model?: string }[] = [];
  function realOf(settings: ModelSettings) {
    const isLike = (other: ModelSettings) =>
      other.orchestrator === settings.orchestrator &&
      sameChoice(other, settings);
    const read = known.find((k) => isLike(k.settings));
    if (read) return read.model;
    launches ??= assignments
      .filter((a) => a.agentId && !a.existingAgentId)
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
    const agents = launches.filter(isLike).map((a) => a.agentId!);
    const model = costs.lastModel(agents) ?? settings.model;
    known.push({ settings, model });
    return model;
  }
  return sameModels(bots.list(), workflows.list(), realOf);
}
