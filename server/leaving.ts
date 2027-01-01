import { type Agent } from "../shared/schema/agents.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { awayAgents } from "./linked.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Projects } from "./services.ts";

// An agent of a tool that its project does not use any more is still there until it ended
// and the owner read what it said.
export const isGoingOn = ({
  status,
  unread,
}: Pick<Agent, "status" | "unread">) =>
  ["running", "waiting"].includes(status) || unread;

// Lets go of a tool that the owner removed from a project, once nothing works there any more.
export function createLeaving(
  projects: Projects,
  // The tools of what is not finished, asked once for all projects.
  toolsOf: () => (projectId: string) => ReadonlySet<OrchestratorId>,
) {
  // What each tool listed when it last answered, and when.
  const lastSeen = new Map<
    OrchestratorId,
    { at: number; agents: Catalog["agents"] }
  >();
  // Whether something of the project is not finished in this tool. Of a silent one, Ducky
  // knows what it listed before, and what Ducky started there since.
  function hasWork(
    { id, sourceId }: DuckyProject,
    tool: OrchestratorId,
    used: ReadonlySet<OrchestratorId>,
  ) {
    const seen = lastSeen.get(tool);
    return (
      used.has(tool) ||
      seen?.agents.some((a) => a.sourceId === sourceId && isGoingOn(a)) ||
      projects
        .assignments(id)
        .some(
          (a) =>
            a.orchestrator === tool &&
            !a.ended &&
            Date.parse(a.createdAt) >= (seen?.at ?? 0),
        )
    );
  }
  // A tool that the owner removed is asked until its last agent there ends.
  function settleLeaving(
    tools: ToolReads[],
    { agents, away, errors, older }: Catalog,
    at: number,
  ) {
    for (const { id } of tools)
      if (!errors.includes(id) && !older.includes(id))
        lastSeen.set(id, {
          at,
          agents: [
            ...agents.filter((a) => a.orchestrator === id),
            // Those of a computer that does not answer still work, for all that Ducky knows.
            // With `at`, its last ones are already in `agents`.
            ...awayAgents(
              away.filter((row) => !row.at),
              id,
              lastSeen.get(id)?.agents,
            ),
          ],
        });
    let used: ReturnType<typeof toolsOf> | undefined;
    for (const project of projects.list()) {
      const { agents: own } = project.services;
      const leaving = own.leaving?.filter((tool) =>
        hasWork(project, tool, (used ??= toolsOf())(project.id)),
      );
      if (leaving?.length !== own.leaving?.length)
        projects.rebind({
          ...project,
          services: {
            ...project.services,
            agents: { ...own, leaving: leaving?.length ? leaving : undefined },
          },
        });
    }
  }
  return { lastSeen, settleLeaving };
}
