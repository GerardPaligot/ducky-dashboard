import { taskIds } from "../shared/links.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";

// Why a task cannot get one more agent. `own` are the launches of the plan that asks.
export function occupiedBy(
  taskId: string,
  {
    agents,
    assignments,
    runs,
    own,
  }: {
    agents: Agent[];
    assignments: Assignment[];
    runs: Run[];
    own: Set<string>;
  },
) {
  const isOwn = (agent: Agent) =>
    own.has(agent.launchId ?? "") ||
    assignments.some((a) => a.agentId === agent.id && own.has(a.requestId));
  const working = agents.find(
    (a) =>
      ["running", "waiting"].includes(a.status) &&
      !isOwn(a) &&
      taskIds(a, { assignments }).includes(taskId),
  );
  if (working)
    return `An agent already works on this task: “${working.title}”.`;
  if (
    runs.some(
      (r) =>
        r.taskId === taskId &&
        !r.dismissed &&
        r.state.kind === "waiting" &&
        !own.has(r.id),
    )
  )
    return "The workflow of this task still runs.";
}
