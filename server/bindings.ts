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
import { whyUnavailable } from "../shared/unavailable.ts";
import {
  examine,
  isGone,
  register,
  toolsFor,
  workspacesOf,
} from "./folders.ts";
import { notListed, toolNames, unknownProject } from "./messages.ts";
import {
  defaultBranch,
  sourceRef,
  type Catalog,
  type Orchestrator,
  type Source,
} from "./orchestrators/index.ts";
import { chosenFor } from "./project-services.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse } from "./route.ts";
import { type Projects, type Services } from "./services.ts";

// Undefined when a project that could also hold the task cannot be read.
export async function boundProjects<P extends DuckyProject>(
  services: Services,
  candidates: P[],
  taskId: string,
): Promise<P[] | undefined> {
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

// Adds a folder to the tools that were chosen and to Ducky, and links its tasks to a
// workspace when there are some. Everything that can be refused is checked before the
// first change, and a second try does only what is missing.
export async function bindProject(
  services: Services,
  projects: Projects,
  directory: () => Promise<Catalog>,
  data: ProjectRequest,
  device: boolean,
) {
  const { orchestrators } = services;
  let catalog = await directory();
  const folder = await examine(services.git, catalog, data.sourceId, {
    home: services.home,
    device,
    added: projects.enabled(),
  });
  const { root, repository } = folder;
  const tools = toolsFor(catalog, orchestrators, folder);
  const missing = tools.filter(
    (t) => !t.known && data.orchestrators.includes(t.id),
  );
  const problem = missing.find((t) => t.problem)?.problem;
  if (problem) return refuse(409, problem + " Nothing was changed.");
  if (!missing.length && !tools.some((t) => t.known))
    return notListed(catalog, "Choose Paseo, Orca or both.", 400);
  const add = async () => {
    if (!missing.length) return folder.source!;
    const added = await register(
      directory,
      orchestrators,
      root,
      missing.map((t) => t.id),
    );
    catalog = added.catalog;
    return added.source;
  };
  if (!("tasks" in data)) {
    await add();
    projects.enable(root);
    return ok();
  }
  const { app, tasks } = data;
  const wanted = data.orchestrators.length ? data.orchestrators : undefined;
  const chosen = (known?: DuckyProject) =>
    chosenFor(known, repository, { app, tasks, tools: wanted });
  const usable = tools
    .filter(
      (t) =>
        !t.problem &&
        (t.known || missing.includes(t)) &&
        (wanted?.includes(t.id) ?? true),
    )
    .map((t) => t.id);
  // The project needs a workspace that one of its own tools has.
  const reached = () =>
    workspacesOf(catalog, root).filter(({ id }) => {
      const handles = catalog.workspaces.get(id)?.handles;
      return !wanted || wanted.some((tool) => handles?.[tool]);
    });
  const workspaces = workspacesOf(catalog, root);
  const current = projects.all();
  const existing = current.find(
    (p) => p.sourceId === root && sameSource(p.tasks, tasks),
  );
  const stale =
    existing && isGone(existing, repository, workspaces) ? existing : undefined;
  // A missing workspace may only be hidden by the tool that did not answer.
  if (stale && catalog.errors.length) return notListed(catalog, "");
  if (existing && !stale) {
    const same =
      "workspaceId" in data
        ? existing.workspaceId === data.workspaceId
        : existing.workspaceName === data.workspaceName;
    if (!same)
      return refuse(
        409,
        tasks.tracker === "asana"
          ? "This Asana project or task already has a workspace binding."
          : "The GitHub Issues of this repository already have a workspace.",
      );
    if (app && app !== existing.services.crashes?.app)
      await services.checkApp(app);
    await add();
    const project = { ...existing, services: chosen(existing) };
    projects.rebind(project);
    projects.enable(root);
    return ok({ project });
  }
  if ("workspaceId" in data) {
    // The main checkout may not be open in a tool yet.
    if (
      data.workspaceId !== root &&
      !workspaces.some((w) => w.id === data.workspaceId)
    )
      return refuse(400, "Choose a workspace in this project.");
    const listed = reached().some((w) => w.id === data.workspaceId);
    if (!listed && data.workspaceId !== root)
      return refuse(
        409,
        "The agent tools of this project do not have this workspace. Choose another one, or add its tool.",
      );
    if (!listed && catalog.ambiguous.has(data.workspaceId)) {
      const { fact, help } = whyUnavailable("name");
      return refuse(409, `${fact} ${help}`);
    }
    if (!listed && !usable.length)
      return refuse(409, tools.find((t) => t.known)!.problem!);
    if (
      current.some(
        (p) => p.workspaceId === data.workspaceId && p.id !== stale?.id,
      )
    )
      return refuse(409, "This workspace already has a project.");
  } else {
    if (workspaces.some((w) => w.name === data.workspaceName))
      return refuse(409, "Choose the existing workspace or use another name.");
    if (!usable.includes(data.orchestrator))
      return refuse(
        409,
        tools.find((t) => t.id === data.orchestrator)?.problem ??
          unknownProject(data.orchestrator, catalog),
      );
  }
  const base =
    "workspaceId" in data ? undefined : await defaultBranch(services.git, root);
  if (base === null)
    return refuse(400, "Set origin/HEAD or use the main checkout.");
  let name = shortName(repository);
  if (tasks.tracker === "asana")
    ({ name } = await services.getAsanaProject(tasks.id, tasks.kind));
  else await services.checkIssues(repository);
  if (app) await services.checkApp(app);

  const source = await add();
  let workspace;
  if ("workspaceId" in data)
    workspace =
      reached().find((w) => w.id === data.workspaceId) ??
      (await openMain(
        orchestrators.filter((o) => usable.includes(o.id)),
        source,
        directory,
      ));
  else {
    const slug = createHash("sha256")
      // Paseo starts from an existing branch of the same name instead of the base.
      .update(
        [
          root,
          tasks.tracker === "asana" ? tasks.id : tasks.tracker,
          stale?.workspaceId ?? "",
        ].join("\0"),
      )
      .digest("hex")
      .slice(0, 20);
    workspace = await orchestrators
      .find((o) => o.id === data.orchestrator)!
      .createWorkspace(
        sourceRef(source, data.orchestrator)!,
        base!,
        "ducky/" + slug,
        data.workspaceName,
      );
  }
  const project = {
    id: stale?.id ?? randomUUID(),
    name,
    tasks,
    sourceId: root,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    repository,
    services: chosen(stale),
  };
  if (stale) projects.rebind(project);
  else projects.save(project);
  projects.enable(root);
  return ok({ project });
}

// Opens the main checkout in a tool that has the project and does not list it.
async function openMain(
  orchestrators: Orchestrator[],
  source: Source,
  directory: () => Promise<Catalog>,
) {
  const root = source.project.id;
  for (const tool of orchestrators) {
    const ref = sourceRef(source, tool.id);
    if (!ref || !tool.openCheckout) continue;
    const opened = await tool.openCheckout(ref).catch(() => undefined);
    // It can open the workspace and still fail to answer.
    if (opened) return opened;
    const later = await directory();
    if (later.workspaces.get(root)?.handles[tool.id])
      return workspacesOf(later, root).find((w) => w.id === root)!;
  }
  throw new Refusal(
    502,
    `${toolNames(source.project.orchestrators)} has the project, but does not list its main checkout yet. Nothing is linked. Try again.`,
  );
}
