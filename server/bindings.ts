import { createHash, randomUUID } from "node:crypto";
import {
  type DuckyProject,
  type ProjectRequest,
} from "../shared/schema/projects.ts";
import {
  issueRepository,
  ownsIssue,
  sameSource,
  shortName,
} from "../shared/tasks.ts";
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
  // An issue names its repository, so nothing has to be read.
  if (issueRepository(taskId))
    return candidates.filter((p) => ownsIssue(p, taskId));
  let unread = false;
  const matches = await Promise.all(
    candidates.map(async (p) => {
      if (p.tasks.tracker !== "asana") return;
      // The tree of a parent task holds only its subtasks.
      if (sameSource(p.tasks, { tracker: "asana", kind: "task", id: taskId }))
        return p;
      const data = await services.readProjectSources(p.tasks, p.repository);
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
  data: ProjectRequest,
) {
  const response = (status: number, body: unknown) => ({ status, body });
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
    (p) => p.sourceId === data.sourceId && sameSource(p.tasks, data.tasks),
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
    if (!same)
      return response(409, {
        error:
          data.tasks.tracker === "asana"
            ? "This Asana project or task already has a workspace binding."
            : "The GitHub Issues of this repository already have a workspace.",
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
  const { tasks } = data;
  let name = shortName(repository);
  if (tasks.tracker === "asana")
    ({ name } = await services.getAsanaProject(tasks.id, tasks.kind));
  else await services.checkIssues(repository);
  let workspace;
  if ("workspaceId" in data)
    workspace = workspaces.find((w) => w.id === data.workspaceId);
  else if (create) {
    const base = await defaultBranch(source.project.id);
    const slug = createHash("sha256")
      // Paseo starts from an existing branch of the same name instead of the base.
      .update(
        [
          source.project.id,
          tasks.tracker === "asana" ? tasks.id : tasks.tracker,
          stale?.workspaceId ?? "",
        ].join("\0"),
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
    name,
    tasks,
    sourceId: source.project.id,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    repository,
  };
  if (stale) projects.rebind(project);
  else projects.save(project);
  return response(200, { project });
}
