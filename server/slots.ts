import { sep } from "node:path";
import { justLaunched } from "../shared/launch.ts";
import { planLimits } from "../shared/plans.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { hiddenIn } from "./linked.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Projects } from "./services.ts";
import { type Stores } from "./storage/index.ts";

export const silent = (catalog: Catalog, tool: OrchestratorId) =>
  catalog.errors.includes(tool) || catalog.absent.includes(tool);

const isWorking = ({ status }: Catalog["agents"][number]) =>
  ["running", "waiting"].includes(status);

// The message of a workflow that asks for the pull request, in the shape of the other
// messages to an agent.
export function openingOf(
  { id, next, state }: Run,
  projects: Projects,
): Assignment | undefined {
  const sent = next.open && projects.publication(next.open.requestId);
  const code = sent && projects.assignment(id);
  if (!code) return;
  const { requestId, agentId, previousUpdate, createdAt, status } = sent;
  const opening = { ...code, requestId, previousUpdate, createdAt, status };
  return {
    ...opening,
    ...{ agentId: undefined, existingAgentId: agentId, planned: undefined },
    // What the agent does since is other work. After a stop, it goes on.
    ended:
      sent.done ||
      state.kind === "ready" ||
      ["review", "fix", "conflicts"].includes(state.step) ||
      undefined,
  };
}

// The places of the agents that Ducky starts without a click. The plans and the
// workflows share them.
export function createSlots({
  plans,
  projects,
  workflows,
}: Pick<Stores, "plans" | "projects" | "workflows">) {
  // An unconfirmed start keeps its place until the owner looked at it.
  const isOpen = ({ requestId, workflow }: Assignment) => {
    const run = workflow && workflows.run(workflow);
    return !!plans.get(requestId) || (!!run && !run.dismissed);
  };

  // Its agent may still work. After some minutes without its project, it is gone.
  const unseen = (record: Assignment, catalog: Catalog) =>
    silent(catalog, record.orchestrator) ||
    ["silent", "checking"].includes(
      hiddenIn(projects, catalog, record)?.kind ?? "",
    );

  function takesPlace(record: Assignment, catalog: Catalog) {
    const { requestId, agentId, existingAgentId, workspaceId } = record;
    if (existingAgentId) {
      if (record.ended) return false;
      const agent = catalog.agents.find((a) => a.id === existingAgentId);
      if (!agent) return unseen(record, catalog) || justLaunched(record);
      return (
        isWorking(agent) ||
        (agent.updatedAt === record.previousUpdate && justLaunched(record))
      );
    }
    // Every chat in the same Orca worktree has the same launch ID.
    const agents = catalog.agents.filter(
      (a) => a.id === agentId || a.launchId === requestId,
    );
    if (agents.some(isWorking)) return true;
    if (agents.some((a) => !agentId || a.id === agentId)) return false;
    // Agents of removed projects are only here.
    if (
      workspaceId &&
      catalog.working.some(
        (path) => path === workspaceId || path.startsWith(workspaceId + sep),
      )
    )
      return true;
    if (unseen(record, catalog)) return !record.ended;
    return justLaunched(record) || (!agentId && isOpen(record));
  }

  // The new agents, without the messages to one that exists. A message has its own end.
  const started = () => projects.unattended().filter((a) => !a.existingAgentId);

  return {
    // Whether an agent may still take a place.
    inUse: () => started().some((a) => !a.ended),
    // Remembers which agents are at rest, for when their tool does not answer.
    settle(catalog: Catalog) {
      for (const record of started()) {
        if (
          silent(catalog, record.orchestrator) ||
          hiddenIn(projects, catalog, record)
        )
          continue;
        const ended = !takesPlace(record, catalog);
        if (ended !== !!record.ended) projects.confirm({ ...record, ended });
      }
    },
    // What holds back every start, however ready it is.
    held(catalog: Catalog, id: string) {
      if (plans.paused())
        return "Planned starts are paused on the Agents page.";
      const taken = [
        ...projects.unattended(),
        ...workflows.runs().flatMap((run) => openingOf(run, projects) ?? []),
      ].filter((a) => a.requestId !== id && takesPlace(a, catalog));
      // One agent can have several messages.
      const agents = new Set(
        taken.map((a) => a.agentId ?? a.existingAgentId ?? a.requestId),
      );
      return agents.size >= planLimits.running
        ? `${planLimits.running} agents that Ducky started are running, or cannot be checked.`
        : undefined;
    },
  };
}

export type Slots = ReturnType<typeof createSlots>;
