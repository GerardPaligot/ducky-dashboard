import {
  unavailableReasons,
  type DuckyProject,
  type LinkedProject,
  type Outage,
  type UnavailableProject,
} from "../shared/schema/projects.ts";
import { silence, unreadOrigin } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Projects } from "./services.ts";

const answered = (handles: object) => Object.keys(handles).length > 0;

// What did not answer about a checkout, or about one of its workspaces.
export function outageOf(
  catalog: Catalog,
  sourceId: string,
  // Whether a tool listed it just now.
  listed: boolean,
): Outage | undefined {
  const { errors, known, memory, sources } = catalog;
  const knows = errors.filter((id) => {
    const roots = known.get(id)?.roots;
    return !roots || roots.has(sourceId);
  });
  const tools = listed || knows.length ? knows : errors;
  const unread = !!sources.find((s) => s.project.id === sourceId)?.unread;
  if (!tools.length && !unread) return;
  const times = [
    ...tools.map((id) => known.get(id)?.at),
    ...(unread ? [memory.origins.get(sourceId)?.at] : []),
  ];
  return {
    reason: [
      ...(tools.length ? [silence(tools, catalog)] : []),
      ...(unread ? [unreadOrigin] : []),
    ].join(" "),
    readAt: times.every((at) => at !== undefined)
      ? new Date(Math.min(...times)).toISOString()
      : undefined,
    blocked: !listed || unread,
  };
}

function locate(
  project: DuckyProject,
  catalog: Catalog,
  enabled: Set<string>,
): LinkedProject | UnavailableProject["reason"] {
  const { sourceId, workspaceId, repository } = project;
  if (!enabled.has(sourceId)) return "disabled";
  const source = catalog.sources.find((s) => s.project.id === sourceId);
  if (source && !source.unread && source.project.repository !== repository)
    return "repository";
  const found = catalog.workspaces.get(workspaceId);
  const workspace = found?.root === sourceId ? found : undefined;
  const listed = !!workspace && answered(workspace.handles);
  // A tool that did not answer may know the workspace, also when it failed only once
  // and the page does not say it yet.
  if (!listed && !catalog.errors.length && !catalog.older.length)
    return catalog.ambiguous.has(workspaceId) ? "name" : "workspace";
  return {
    ...project,
    workspaceName: workspace?.name ?? project.workspaceName,
    outage: outageOf(catalog, sourceId, listed),
  };
}

// The projects to show, and why the others are certainly not there.
export function linkedProjects(projects: Projects, catalog: Catalog) {
  const enabled = projects.enabled();
  const shown: LinkedProject[] = [];
  const unavailable: UnavailableProject[] = [];
  for (const project of projects.all()) {
    const found = locate(project, catalog, enabled);
    if (typeof found === "string")
      unavailable.push({ id: project.id, name: project.name, reason: found });
    else shown.push(found);
  }
  return { shown, unavailable };
}

// A linked project, or what to answer without it. An action also needs that nothing
// it depends on is silent.
export function findLinked(
  projects: Projects,
  catalog: Catalog,
  id: string,
  use: "act" | "read" = "act",
) {
  const refuse = (status: number, error: string) => ({
    status,
    body: { error },
  });
  const { shown, unavailable } = linkedProjects(projects, catalog);
  const project = shown.find((p) => p.id === id);
  if (project?.outage?.blocked && use === "act")
    return refuse(502, project.outage.reason + " Try again.");
  if (project) return project;
  const gone = unavailable.find((p) => p.id === id);
  return refuse(
    404,
    gone
      ? "This project is unavailable. " + unavailableReasons[gone.reason]
      : "This project is not linked any more.",
  );
}

// The checkouts of the tools, with what did not answer about them.
export const linkableSources = (catalog: Catalog) =>
  catalog.sources.map(({ project, handles }) => ({
    ...project,
    outage: outageOf(catalog, project.id, answered(handles)),
  }));
