import { createHash, randomUUID } from "node:crypto";
import { projectRequest, type DuckyProject } from "../shared/schema.ts";
import { toolErrors, unknownProject } from "./messages.ts";
import {
  defaultBranch,
  sourceRef,
  type Catalog,
} from "./orchestrators/index.ts";
import { type Projects, type Services } from "./services.ts";

// Undefined when a project that could also hold the task cannot be read.
export async function boundProjects(
  services: Services,
  candidates: DuckyProject[],
  taskId: string,
) {
  let unread = false;
  const matches = await Promise.all(
    candidates.map(async (p) => {
      // The tree of a parent task holds only its subtasks.
      if (p.asanaKind === "task" && p.asanaProjectId === taskId) return p;
      const data = await services.readProjectSources(
        p.asanaProjectId,
        p.repository,
        p.asanaKind,
      );
      if (data.tasks.some((t) => t.id === taskId && !t.linkedOnly)) return p;
      if (data.errors.asana) unread = true;
    }),
  );
  return unread ? undefined : matches.filter((p) => !!p);
}

export async function bindProject(
  services: Services,
  projects: Projects,
  directory: () => Promise<Catalog>,
  value: unknown,
) {
  const response = (status: number, body: unknown) => ({ status, body });
  const request = projectRequest.safeParse(value);
  if (!request.success)
    return response(400, {
      error: "Choose an existing workspace or enter a workspace name.",
    });
  const data = request.data;
  const catalog = await directory();
  const source = catalog.sources.find(
    (d) => d.project.enabled && d.project.id === data.sourceId,
  );
  if (!source)
    return catalog.errors.length
      ? response(502, { error: toolErrors(catalog)[catalog.errors[0]] })
      : response(403, { error: "Enable this project first." });
  const { repository, workspaces } = source.project;
  if (!repository)
    return response(400, { error: "This project needs a GitHub origin." });
  const current = projects.list();
  const existing = current.find(
    (p) =>
      p.sourceId === data.sourceId && p.asanaProjectId === data.asanaProjectId,
  );
  const stale =
    existing &&
    (existing.repository !== repository ||
      !workspaces.some((w) => w.id === existing.workspaceId))
      ? existing
      : undefined;
  // A missing workspace may only be hidden by the tool that did not answer.
  if (stale && catalog.errors.length)
    return response(502, { error: toolErrors(catalog)[catalog.errors[0]] });
  if (existing && !stale) {
    const same =
      "workspaceId" in data
        ? existing.workspaceId === data.workspaceId
        : existing.workspaceName === data.workspaceName;
    if (!same || existing.asanaKind !== data.asanaKind)
      return response(409, {
        error: "This Asana project or task already has a workspace binding.",
      });
    return response(200, { project: existing });
  }
  if ("workspaceId" in data) {
    if (!workspaces.some((w) => w.id === data.workspaceId))
      return response(400, {
        error: "Choose a workspace in this project.",
      });
    if (
      current.some(
        (p) => p.workspaceId === data.workspaceId && p.id !== stale?.id,
      )
    )
      return response(409, {
        error: "This workspace already has a project.",
      });
  } else if (workspaces.some((w) => w.name === data.workspaceName)) {
    return response(409, {
      error: "Choose the existing workspace or use another name.",
    });
  }
  let create;
  if (!("workspaceId" in data)) {
    const orchestrator = services.orchestrators.find(
      (o) => o.id === data.orchestrator,
    );
    const ref = sourceRef(source, data.orchestrator);
    if (!orchestrator || !ref)
      return response(409, {
        error: unknownProject(data.orchestrator, catalog),
      });
    create = { orchestrator, ref, title: data.workspaceName };
  }
  const asana = await services.getAsanaProject(
    data.asanaProjectId,
    data.asanaKind,
  );
  let workspace;
  if ("workspaceId" in data)
    workspace = workspaces.find((w) => w.id === data.workspaceId);
  else if (create) {
    const base = await defaultBranch(source.project.id);
    const slug = createHash("sha256")
      // Paseo starts from an existing branch of the same name instead of the base.
      .update(
        [source.project.id, asana.id, stale?.workspaceId ?? ""].join("\0"),
      )
      .digest("hex")
      .slice(0, 20);
    if (base)
      workspace = await create.orchestrator.createWorkspace(
        create.ref,
        base,
        "ducky/" + slug,
        create.title,
      );
  }
  if (!workspace)
    return response(400, {
      error: "Set origin/HEAD or import an existing workspace.",
    });
  const project = {
    id: stale?.id ?? randomUUID(),
    name: asana.name,
    asanaProjectId: asana.id,
    asanaKind: asana.asanaKind,
    sourceId: source.project.id,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    repository,
  };
  if (stale) projects.rebind(project);
  else projects.save(project);
  return response(200, { project });
}
