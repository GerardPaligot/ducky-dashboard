import { toolsOn } from "../shared/schema/computers.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { concerns } from "../shared/services.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";

// Which agent tools something in Ducky needs.
export function usedTools(
  { computers }: Pick<Services, "computers">,
  { projects }: Pick<Stores, "projects">,
) {
  // An agent of a removed project that works without a click still takes a place.
  const isUsed = (tool: OrchestratorId) => {
    const linked = projects.all();
    return (
      [...projects.enabled()].some((root) => {
        const own = linked.filter((p) => p.sourceId === root);
        // A folder without tasks shows the agents of every tool.
        return !own.length || own.some((p) => concerns(p, tool));
      }) ||
      projects.unattended().some((a) => !a.ended && a.orchestrator === tool)
    );
  };
  return {
    isUsed,
    // Also a tool where Ducky started an agent before. It can still have what the agent used.
    wasUsed: (tool: OrchestratorId) =>
      isUsed(tool) ||
      projects
        .all()
        .some((p) =>
          projects.assignments(p.id).some((a) => a.orchestrator === tool),
        ),
    // Those of the other computers that have a project. The others are asked nothing.
    elsewhere() {
      const used = new Set(projects.checkouts().map((c) => c.computer));
      return (computers?.on() ?? []).flatMap((saved) =>
        used.has(saved.id)
          ? toolsOn(saved).map((id) => ({ id, computer: saved.id }))
          : [],
      );
    },
  };
}
