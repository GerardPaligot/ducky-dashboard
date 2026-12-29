import {
  agentServices,
  codeServices,
  crashServices,
  taskServices,
} from "../../services/index.ts";
import { type Issue } from "../../shared/schema/issues.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { serviceIds, type ServiceId } from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { serviceNames } from "../../shared/services.ts";

// The notice that a page has for each service.
export const noticeOf: Record<ServiceId, string> = {
  ...Object.fromEntries(agentServices().map((s) => [s.id, s.id])),
  ...Object.fromEntries(taskServices().map((s) => [s.id, s.errors])),
  ...Object.fromEntries(codeServices().map((s) => [s.id, s.errors])),
  ...Object.fromEntries(crashServices().map((s) => [s.id, s.errors])),
};

const isTool = (id: ServiceId) => orchestratorId.safeParse(id).success;

export interface UsedService {
  id: ServiceId;
  name: string;
  // What does not work, and the projects that have the problem.
  problem?: string;
  projects: string[];
  // Every project that uses it paused it.
  paused: boolean;
}

// The services that at least one project uses. A folder without tasks uses the agent tools
// that have it.
export function usedServices({
  errors,
  projects = [],
  sources = [],
}: Pick<Snapshot, "errors" | "projects" | "sources">): UsedService[] {
  const bare = sources.filter(
    (s) => !projects.some((p) => p.sourceId === s.id),
  );
  return serviceIds.flatMap((id) => {
    const rows = projects.flatMap(({ name, uses = [] }) =>
      uses.filter((s) => s.id === id).map((status) => ({ name, status })),
    );
    const folders = bare.filter(({ orchestrators }) =>
      orchestrators.some((tool) => tool === id),
    );
    const notice = errors[noticeOf[id]];
    // No folder lists a tool that does not answer.
    const isSilent = isTool(id) && bare.length > 0 && !!notice;
    if (!rows.length && !folders.length && !isSilent) return [];
    const failed = rows.filter(({ status }) => status.problem);
    return {
      ...{ id, name: serviceNames[id] },
      problem: failed[0]?.status.problem ?? (isSilent ? notice : undefined),
      projects: [...new Set(failed.map(({ name }) => name))],
      paused:
        rows.length > 0 &&
        !folders.length &&
        rows.every(({ status }) => status.pausedAt),
    };
  });
}

// The notices for the top of a page. A project has its own services next to it, so there
// they say nothing about the ones of another project.
export function noticesFor(
  data: Snapshot,
  project?: LinkedProject,
): [string, string][] {
  const used = usedServices(data);
  return (Object.entries(data.errors) as [string, string][]).flatMap(
    ([source, reason]) => {
      const id = serviceIds.find((id) => noticeOf[id] === source);
      if (!id) return [[source, reason]];
      if (project) return [];
      const names = used.find((s) => s.id === id)?.projects ?? [];
      return [
        [source, names.length ? `${reason} In ${names.join(", ")}.` : reason],
      ];
    },
  );
}

// The projects that have the app of a crash or an ANR.
export const projectsOf = (
  { app }: Pick<Issue, "app">,
  { projects = [] }: Pick<Snapshot, "projects">,
) =>
  projects.filter(
    ({ services: { crashes } }) =>
      crashes?.app.toLowerCase() === app.toLowerCase(),
  );

// The project of a crash. Several can have the same app, and then the one on screen wins.
export const crashProject = (
  issue: Pick<Issue, "app">,
  data: Pick<Snapshot, "projects">,
  projectId?: string,
) => {
  const own = projectsOf(issue, data);
  return own.find((p) => p.id === projectId) ?? own[0];
};

export const usesCrashes = ({ projects = [] }: Snapshot) =>
  projects.some((p) => p.services.crashes);
