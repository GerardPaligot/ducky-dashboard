import { computerOf } from "../shared/places.ts";
import { chooseTools } from "../shared/services.ts";
import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import {
  type DuckyProject,
  type ProjectRequest,
} from "../shared/schema/projects.ts";
import {
  hasCode,
  ownsTask,
  taskRepository,
  sameSource,
  shortName,
} from "../shared/tasks.ts";
import { tasksIn, tasksOf } from "../services/index.ts";
import { folderRepository } from "../services/none/index.ts";
import { whyUnavailable } from "../shared/unavailable.ts";
import {
  chooserOn,
  examine,
  isGone,
  noOrigin,
  openMain,
  register,
  toolsFor,
  workspacesOf,
} from "./folders.ts";
import { type Git } from "./git.ts";
import { homeOf } from "./located.ts";
import { notListed, unknownProject } from "./messages.ts";
import {
  defaultBranch,
  noDefaultBranch,
  withLocalDefaults,
  sourceRef,
  type Catalog,
} from "./orchestrators/index.ts";
import { chosenFor, onlyHere, whyMisplaced } from "./project-services.ts";
import { ok, refuse } from "./route.ts";
import { type Projects, type Services } from "./services.ts";

// Undefined when a project that could also hold the task cannot be read.
export async function boundProjects<P extends DuckyProject>(
  services: Services,
  candidates: P[],
  taskId: string,
): Promise<P[] | undefined> {
  // Nothing has to be read for an ID that names its repository.
  if (taskRepository(taskId))
    return candidates.filter((p) => ownsTask(p, taskId));
  const { errors, isParent, tracker } = tasksOf(taskId);
  let unread = false;
  const matches = await Promise.all(
    candidates.map(async (p) => {
      if (p.tasks.tracker !== tracker) return;
      // The tree of a parent task holds only its subtasks.
      if (isParent?.(p.tasks, taskId)) return p;
      const data = await services.readProjectSources(p.tasks, p.repository);
      if (data.tasks.some((t) => t.id === taskId && !t.linkedOnly)) return p;
      if (data.errors[errors]) unread = true;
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
  // The project is not there yet, so nothing else knows that its code stays here.
  const startAt = (git: Git, root: string) =>
    defaultBranch(
      withLocalDefaults(git, () => "code" in data && data.code === "none"),
      root,
    );
  const isIn = (root: string) => projects.enabled().has(root);
  let catalog = await directory();
  const computer = computerOf(data.sourceId);
  const chooser = chooserOn(
    services,
    { device, added: projects.enabled() },
    computer,
  );
  const folder = await examine(services, catalog, data.sourceId, chooser);
  const { root } = folder;
  const home = homeOf(projects, root);
  if (home !== root)
    return refuse(
      409,
      "This folder is already the one of a project that is in Ducky from another computer. Choose where that project runs instead.",
    );
  if (
    device &&
    "tasks" in data &&
    tasksIn(data.tasks).commands &&
    !projects
      .list()
      .some((p) => p.sourceId === root && sameSource(p.tasks, data.tasks))
  )
    return refuse(403, onlyHere + " Nothing was changed.");
  // Before the project is there, because one without a folder can do nothing.
  const place = () => {
    if (!computer || projects.checkoutsOf(root)[0]) return;
    projects.saveCheckout({ home: root, computer, root, workspaceId: root });
    projects.runOn(root, computer);
  };
  const tools = toolsFor(catalog, orchestrators, folder, chooser.there);
  const missing = tools.filter(
    (t) => !t.known && data.orchestrators.includes(t.id),
  );
  const problem = missing.find((t) => t.problem)?.problem;
  if (problem) return refuse(409, problem + " Nothing was changed.");
  const isIdle = "agents" in data && data.agents === "none";
  if (isIdle && data.orchestrators.length)
    return refuse(400, "Choose the agent tools, or None.");
  if (!isIdle && !missing.length && !tools.some((t) => t.known))
    return notListed(catalog, chooseTools(), 400);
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
    place();
    projects.enable(root);
    return ok();
  }
  const { tasks } = data;
  const isAlone = data.code === "none";
  if (!isAlone && !folder.repository) return refuse(400, noOrigin());
  const repository =
    isAlone || !folder.repository ? folderRepository(root) : folder.repository;
  const refused = whyMisplaced(root, repository, tasks);
  if (refused) return refuse(409, refused);
  const wanted =
    isIdle || data.orchestrators.length ? data.orchestrators : undefined;
  const base = isAlone ? await services.git.localDefault(root) : undefined;
  const chosen = (known?: DuckyProject) =>
    chosenFor(known, { base, repository }, { tasks, tools: wanted });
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
  const differs = (p: DuckyProject) => hasCode(p) === isAlone;
  if (
    current.some(
      (p) =>
        p.sourceId === root && differs(p) && (p !== existing || isIn(root)),
    )
  )
    return refuse(
      409,
      "Code is one choice for the whole folder, and another choice is in use. Change it in the services of its project." +
        " Nothing was changed.",
    );
  const stale =
    existing && (differs(existing) || isGone(existing, repository, workspaces))
      ? existing
      : undefined;
  // A missing workspace may only be hidden by the tool that did not answer.
  if (stale && catalog.errors.length) return notListed(catalog, "");
  if (existing && !stale) {
    const same =
      "workspaceId" in data
        ? isIdle || existing.workspaceId === data.workspaceId
        : existing.workspaceName === data.workspaceName;
    if (!same) return refuse(409, tasksIn(tasks).taken.linked);
    const source = await add();
    // It can have had no agent tool, and a tool does not list each main checkout.
    if (
      !isIdle &&
      existing.workspaceId === root &&
      !reached().some((w) => w.id === root)
    )
      await openMain(
        orchestrators.filter((o) => usable.includes(o.id)),
        source,
        directory,
      );
    const project = { ...existing, services: chosen(existing) };
    projects.rebind(project);
    projects.enable(root);
    return ok({ project });
  }
  if (isIdle) {
    if (!("workspaceId" in data) || data.workspaceId !== root)
      return refuse(
        400,
        "A project without an agent tool uses the main checkout of its folder.",
      );
    if (current.some((p) => p.workspaceId === root && p.id !== stale?.id))
      return refuse(409, "This workspace already has a project.");
  } else if ("workspaceId" in data) {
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
  const start =
    "workspaceId" in data ? undefined : await startAt(services.git, root);
  if (start === null)
    return refuse(
      400,
      isAlone
        ? noDefaultBranch(false)
        : "Set origin/HEAD or use the main checkout.",
    );
  const { name = shortName(repository) } = await services.checkTasks({
    ...{ repository, tasks },
  });

  let workspace;
  if (isIdle) workspace = { id: root, name: basename(root) };
  else if ("workspaceId" in data) {
    const source = await add();
    workspace =
      reached().find((w) => w.id === data.workspaceId) ??
      (await openMain(
        orchestrators.filter((o) => usable.includes(o.id)),
        source,
        directory,
      ));
  } else {
    const source = await add();
    const slug = createHash("sha256")
      // A tool can start from an existing branch of the same name instead of the base.
      .update(
        [root, tasks.id ?? tasks.tracker, stale?.workspaceId ?? ""].join("\0"),
      )
      .digest("hex")
      .slice(0, 20);
    workspace = await orchestrators
      .find((o) => o.id === data.orchestrator)!
      .createWorkspace(
        sourceRef(source, data.orchestrator)!,
        start!,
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
  place();
  if (stale) projects.rebind(project);
  else projects.save(project);
  projects.enable(root);
  return ok({ project });
}
