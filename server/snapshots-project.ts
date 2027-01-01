// What a build about one project reads.
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { hintsOf, withRequests, type Read } from "./scopes.ts";
import { type Services } from "./services.ts";

// The tasks that only projects with paused tasks gave to an agent.
export function restingTasks(
  projects: LinkedProject[],
  assignments: Assignment[],
) {
  const paused = new Set(
    projects.filter((p) => p.services.tasks.pausedAt).map((p) => p.id),
  );
  const resting = new Set<string>();
  for (const { projectId, taskId } of assignments)
    if (taskId && paused.has(projectId)) resting.add(taskId);
  for (const { projectId, taskId } of assignments)
    if (taskId && !paused.has(projectId)) resting.delete(taskId);
  return resting;
}

// All that the page of a project lists, with what only the personal list says.
export async function readProject(
  services: Services,
  project: LinkedProject,
  rows: Agent[],
  assignments: Assignment[],
  agentTaskIds: string[],
  urls: string[],
): Promise<Read> {
  const active = assignments.filter(
    (a) => a.status === "started" || a.status === "uncertain",
  );
  const hints = hintsOf(rows, urls);
  const [personal, listed] = await Promise.all([
    services.readSources(
      agentTaskIds,
      hints,
      [project],
      restingTasks([project], assignments),
    ),
    services.readProjectSources(
      project.tasks,
      project.repository,
      active.flatMap((a) => (a.taskId ? [a.taskId] : [])),
      {
        prNumbers: [
          ...hints.prNumbers,
          ...active.flatMap((a) => (a.prNumber ? [a.prNumber] : [])),
        ],
        branches: hints.branches,
      },
      true,
    ),
  ]);
  const known = new Set(listed.tasks.map((t) => t.id));
  return {
    ...personal,
    tasks: [...listed.tasks, ...personal.tasks.filter((t) => !known.has(t.id))],
    prs: withRequests(listed.prs, personal.prs),
    errors: { ...personal.errors, ...listed.errors },
  };
}
