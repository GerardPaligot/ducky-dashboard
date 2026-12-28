import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  type ChosenServices,
  type PauseRequest,
  type ProjectServices,
  type ServicesRequest,
} from "../shared/schema/services.ts";
import { orchestratorId } from "../shared/schema/tools.ts";
import { usesTool } from "../shared/services.ts";
import { sameSource, shortName } from "../shared/tasks.ts";
import { whyUnavailable } from "../shared/unavailable.ts";
import { type Context } from "./context.ts";
import { undecided } from "./decisions.ts";
import { examine, openMain, register, toolsFor } from "./folders.ts";
import { notInDucky } from "./messages.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";

const unchanged = " Nothing was changed.";

const sameTasks =
  "Another project of this folder already has these tasks. Choose others.";

// The services of a project after a choice. What stays the same keeps its pause.
export function chosenFor(
  known: DuckyProject | undefined,
  repository: string,
  {
    app,
    tasks,
    tools,
  }: Partial<ChosenServices> & Pick<ChosenServices, "tasks">,
): ProjectServices {
  const { agents, code, crashes, tasks: list } = known?.services ?? {};
  const removed = orchestratorId.options.filter(
    (tool) => known && tools && !tools.includes(tool) && usesTool(known, tool),
  );
  const leaving = [...new Set([...(agents?.leaving ?? []), ...removed])].filter(
    (tool) => !tools?.includes(tool),
  );
  return {
    agents: tools
      ? { tools, leaving: leaving.length ? leaving : undefined }
      : (agents ?? {}),
    tasks:
      known && sameSource(known.tasks, tasks)
        ? { ...list, source: tasks }
        : {
            source: tasks,
            hadIssues:
              list?.hadIssues ??
              (list?.source.tracker === "github" || undefined),
          },
    code: { ...code, repository },
    crashes: app ? { ...(crashes?.app === app && crashes), app } : undefined,
  };
}

// The work that needs the task list of a project, in the words of the page.
function workOn(
  stores: Pick<
    Stores,
    "designs" | "plans" | "projects" | "roadmaps" | "workflows"
  >,
  id: string,
) {
  const { plans, roadmaps, workflows } = stores;
  return [
    ...roadmaps
      .list()
      .filter(
        (r) =>
          r.projectId === id && ["proposed", "running"].includes(r.state.kind),
      )
      .map(({ steps }) => `the plan with “${steps[0].title}”`),
    ...plans
      .list()
      .filter((p) => p.request.projectId === id)
      .map((p) => `the planned agent of “${p.title}”`),
    ...undecided(stores)
      .filter((d) => d.projectId === id)
      .map((d) => `the design of “${d.title}”`),
    ...workflows
      .runs()
      .filter(
        (r) => r.projectId === id && !r.dismissed && r.state.kind !== "stopped",
      )
      .map((r) => `the workflow of “${r.title}”`),
  ];
}

// Why the task list of a project cannot change now. The owner ends these first.
function whyHeld(stores: Parameters<typeof workOn>[0], id: string) {
  const work = workOn(stores, id);
  if (!work.length) return;
  const more = work.length - 5;
  const names = [
    ...work.slice(0, 5),
    ...(more > 0 ? [`${more} more`] : []),
  ].join(", ");
  return `The task list cannot change while Ducky works on it. End this first: ${names}.${unchanged}`;
}

// Everything that can be refused is checked before the first change.
export async function changeServices(
  ducky: Context,
  { projectId, ...wanted }: ServicesRequest,
  device: boolean,
): Promise<Answer> {
  const { everyTool, projects, services } = ducky;
  const find = () => projects.list().find((p) => p.id === projectId);
  const project = find();
  if (!project) return refuse(404, notInDucky);
  const { repository, sourceId } = project;
  const { app, tasks } = wanted;
  const isSame = sameSource(project.tasks, tasks);
  const held = isSame ? undefined : whyHeld(ducky, projectId);
  if (held) return refuse(409, held);
  const others = () =>
    projects
      .all()
      .some(
        (p) =>
          p.id !== projectId &&
          p.sourceId === sourceId &&
          sameSource(p.tasks, tasks),
      );
  if (others()) return refuse(409, sameTasks + unchanged);
  const catalog = await everyTool();
  const folder = await examine(services.git, catalog, sourceId, {
    home: services.home,
    device,
    added: projects.enabled(),
  });
  if (folder.repository !== repository) {
    const { fact, help } = whyUnavailable("repository", repository, {
      kind: "github",
      repository: folder.repository,
    });
    return refuse(409, `${fact} ${help}${unchanged}`);
  }
  const tools = toolsFor(catalog, services.orchestrators, folder);
  // One that it had can be silent for a moment, which is no reason to lose it.
  const missing = tools.filter(
    (t) =>
      wanted.tools.includes(t.id) &&
      !t.known &&
      !project.services.agents.tools?.includes(t.id),
  );
  const problem = missing.find((t) => t.problem)?.problem;
  if (problem) return refuse(409, problem + unchanged);
  // Its workspace must stay in a tool that Ducky asks.
  const place = catalog.workspaces.get(project.workspaceId);
  if (
    project.workspaceId !== sourceId &&
    place &&
    !wanted.tools.some((id) => place.handles[id] || catalog.errors.includes(id))
  )
    return refuse(
      409,
      `Only the tool that you remove has the workspace ${project.workspaceName} of this project. Keep that tool.${unchanged}`,
    );
  let { name } = project;
  if (!isSame) {
    name = shortName(repository);
    if (tasks.tracker === "asana")
      ({ name } = await services.getAsanaProject(tasks.id, tasks.kind));
    else await services.checkIssues(repository);
  }
  if (app && app !== project.services.crashes?.app)
    await services.checkApp(app);
  const { catalog: listed, source } = missing.length
    ? await register(
        everyTool,
        services.orchestrators,
        sourceId,
        missing.map((t) => t.id),
      )
    : { catalog, source: folder.source };
  // A tool can have the folder and not its main checkout, where this project works.
  const main = listed.workspaces.get(sourceId);
  if (
    project.workspaceId === sourceId &&
    source &&
    !wanted.tools.some((id) => main?.handles[id] || listed.errors.includes(id))
  )
    await openMain(
      services.orchestrators.filter((o) => wanted.tools.includes(o.id)),
      source,
      everyTool,
    );
  // What happened meanwhile counts, and nothing below waits.
  const now = find();
  if (!now) return refuse(404, notInDucky);
  const late = isSame ? undefined : whyHeld(ducky, projectId);
  if (late) return refuse(409, late);
  if (!sameSource(now.tasks, project.tasks) || others())
    return refuse(
      409,
      "This project changed meanwhile. Open its services again." + unchanged,
    );
  const changed = {
    ...{ ...now, name, tasks },
    services: chosenFor(now, repository, wanted),
  };
  projects.rebind(changed);
  return ok({ project: changed });
}

export function pauseService(
  { projects }: Pick<Context, "projects">,
  { paused, projectId, role }: PauseRequest,
): Answer {
  const project = projects.list().find((p) => p.id === projectId);
  if (!project) return refuse(404, notInDucky);
  const service = project.services[role];
  if (!service)
    return refuse(409, "This project does not use Play Console any more.");
  // A second click changes nothing.
  if (!!service.pausedAt === paused) return ok();
  const at = new Date().toISOString();
  projects.rebind({
    ...project,
    services: {
      ...project.services,
      [role]: {
        ...service,
        pausedAt: paused ? at : undefined,
        resumedAt: paused ? undefined : at,
      },
    },
  });
  return ok();
}
