import { type ComputerId } from "../../shared/places.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { undecided } from "../decisions.ts";
import { isGoingOn } from "../leaving.ts";
import { whereOfWork } from "../located.ts";
import { type Stores } from "../storage/index.ts";
import { type Computers } from "./index.ts";

// A piece of work that would lose its agents if Ducky stopped to use this tool there. In the
// words of the page.
export function workThere(
  stores: Pick<Stores, "designs" | "plans" | "projects" | "workflows">,
  computers: Pick<Computers, "lastOf">,
  // The tools of what is not finished, asked once for all projects.
  toolsOf: () => (projectId: string) => ReadonlySet<OrchestratorId>,
  computer: ComputerId,
  tool: OrchestratorId,
): string | undefined {
  const { plans, projects, workflows } = stores;
  const used = toolsOf();
  const isThere = ({ id, projectId }: { id: string; projectId: string }) =>
    whereOfWork(stores, id)?.computer === computer && used(projectId).has(tool);
  const run = workflows
    .runs()
    .find((r) => !r.dismissed && r.state.kind !== "stopped" && isThere(r));
  if (run) return `the workflow of “${run.title}”`;
  const design = undecided(stores).find(isThere);
  if (design) return `the design of “${design.title}”`;
  const plan = plans
    .list()
    .find(
      ({ request }) =>
        request.computer === computer && request.orchestrator === tool,
    );
  if (plan) return `the planned agent of “${plan.title}”`;
  const last = computers.lastOf(tool, computer);
  const agents = new Map(last?.inventory.agents.map((a) => [a.id, a]));
  const working = projects
    .allAssignments()
    .filter((a) => a.computer === computer && a.orchestrator === tool)
    .some(({ agentId, createdAt, ended }) => {
      const agent = agentId ? agents.get(agentId) : undefined;
      if (agent) return isGoingOn(agent);
      // It is not in a list of before its start.
      return !ended && (!last || createdAt >= last.at);
    });
  return working ? "an agent of Ducky" : undefined;
}
