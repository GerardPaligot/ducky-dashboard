import { isOpenSplit } from "../shared/splits.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  type ChosenServices,
  type PauseRequest,
  type ProjectServices,
  type ServicesRequest,
} from "../shared/schema/services.ts";
import { type TaskSource } from "../shared/schema/tasks.ts";
import { orchestratorId } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { tasksIn } from "../services/index.ts";
import { usesTool } from "../shared/services.ts";
import { folderRepository } from "../services/none/index.ts";
import {
  hasCode,
  hasList,
  isRepositoryList,
  isWritten,
  sameSource,
  shortName,
  withoutList,
} from "../shared/tasks.ts";
import { whyUnavailable } from "../shared/unavailable.ts";
import { type Context } from "./context.ts";
import { undecided } from "./decisions.ts";
import {
  chooserOn,
  examine,
  noOrigin,
  openMain,
  register,
  toolsFor,
} from "./folders.ts";
import { notInDucky } from "./messages.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { checkoutAt } from "./located.ts";
import { computerOf } from "../shared/places.ts";

const unchanged = " Nothing was changed.";

// For a list that a command of the owner reads.
export const onlyHere =
  "Only the page on the computer of Ducky can choose this list.";

const sameTasks =
  "Another project of this folder already has these tasks. Choose others.";

// Why a project cannot have this list.
export function whyMisplaced(
  root: string,
  repository: string,
  tasks: TaskSource,
) {
  if (isRepositoryList(tasks) && !hasCode({ repository }))
    return `The tasks in ${tasksIn(tasks).label} need the code there too. Choose None or another service for Tasks.${unchanged}`;
  if (!hasList({ tasks }) && !sameSource(tasks, withoutList(root)))
    return "Open this form again, then choose the tasks." + unchanged;
}

// The services of a project after a choice. What stays the same keeps its pause.
// Where the code of a project is.
type Place = Pick<ProjectServices["code"], "base" | "repository">;

export function chosenFor(
  known: DuckyProject | undefined,
  { base = known?.services.code.base, repository }: Place,
  { tasks, tools }: Partial<ChosenServices> & Pick<ChosenServices, "tasks">,
): ProjectServices {
  const { agents, code, tasks: list } = known?.services ?? {};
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
              ((list && isRepositoryList(list.source)) || undefined),
          },
    code: {
      ...(code?.repository === repository && code),
      ...(base && { base }),
      repository,
    },
  };
}

// The work that needs the task list of a project, in the words of the page. What the owner
// wrote needs none. Without `needs`, it is the work that needs its code service.
function workOn(
  stores: Pick<
    Stores,
    "designs" | "plans" | "projects" | "roadmaps" | "splits" | "workflows"
  >,
  id: string,
  needs: "code" | "tasks",
) {
  const { plans, roadmaps, splits, workflows } = stores;
  const isFree = ({ next, taskId }: Pick<Run, "next" | "taskId">) =>
    needs === "code" ? !!next.local?.stays : !!taskId && isWritten(taskId);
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
      .filter(
        ({ request: { projectId, taskId } }) =>
          projectId === id &&
          !(needs === "tasks" && taskId && isWritten(taskId)),
      )
      .map((p) => `the planned agent of “${p.title}”`),
    ...splits
      .list()
      .filter(
        (s) =>
          s.projectId === id &&
          isOpenSplit(s) &&
          !(needs === "tasks" && isWritten(s.taskId)),
      )
      .map((s) => `the split of “${s.title}”`),
    ...undecided(stores)
      .filter(
        (d) =>
          d.projectId === id && !(needs === "tasks" && isWritten(d.taskId)),
      )
      .map((d) => `the design of “${d.title}”`),
    ...workflows
      .runs()
      .filter(
        (r) =>
          r.projectId === id &&
          !r.dismissed &&
          r.state.kind !== "stopped" &&
          !isFree(r),
      )
      .map((r) => `the workflow of “${r.title}”`),
  ];
}

// Why the task list or the code of a project cannot change now. The owner ends these first.
function whyHeld(
  stores: Parameters<typeof workOn>[0],
  ids: string[],
  needs: "code" | "tasks",
) {
  const work = ids.flatMap((id) => workOn(stores, id, needs));
  if (!work.length) return;
  const more = work.length - 5;
  const names = [
    ...work.slice(0, 5),
    ...(more > 0 ? [`${more} more`] : []),
  ].join(", ");
  return `${needs === "code" ? "Code" : "The task list"} cannot change while Ducky works on it. End this first: ${names}.${unchanged}`;
}

// Everything that can be refused is checked before the first change.
export async function changeServices(
  ducky: Context,
  { projectId, code, ...wanted }: ServicesRequest,
  device: boolean,
): Promise<Answer> {
  const { everyTool, projects, services } = ducky;
  const find = () => projects.list().find((p) => p.id === projectId);
  const project = find();
  if (!project) return refuse(404, notInDucky);
  const { sourceId } = project;
  const at = checkoutAt(projects, project);
  if (!at) return refuse(409, "This project has no folder any more.");
  const { root, workspace: main } = at;
  const { tasks } = wanted;
  const isSame = sameSource(project.tasks, tasks);
  if (device && !isSame && tasksIn(tasks).commands)
    return refuse(403, onlyHere + unchanged);
  // Code is one choice for the whole folder, because its projects share their worktrees.
  const isAlone = code === "none";
  const movesCode = hasCode(project) === isAlone;
  const together = () => projects.all().filter((p) => p.sourceId === sourceId);
  const heldNow = () =>
    (isSame ? undefined : whyHeld(ducky, [projectId], "tasks")) ??
    (movesCode
      ? whyHeld(
          ducky,
          together().map((p) => p.id),
          "code",
        )
      : undefined);
  const held = heldNow();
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
  const chooser = chooserOn(
    services,
    // The project itself is in Ducky, whatever the name of its folder there.
    { device, added: new Set([...projects.enabled(), root]) },
    computerOf(root),
  );
  const folder = await examine(services, catalog, root, chooser);
  if (!isAlone && !folder.repository)
    return refuse(409, noOrigin() + unchanged);
  const repository =
    isAlone || !folder.repository
      ? folderRepository(sourceId)
      : folder.repository;
  if (!movesCode && repository !== project.repository) {
    const { fact, help } = whyUnavailable("repository", project.repository, {
      kind: "known",
      repository,
    });
    return refuse(409, `${fact} ${help}${unchanged}`);
  }
  const misplaced = together()
    .map((p) => (p.id === projectId ? tasks : p.tasks))
    .map((list) => whyMisplaced(sourceId, repository, list))
    .find(Boolean);
  if (misplaced) return refuse(409, misplaced);
  const tools = toolsFor(
    ...([catalog, services.orchestrators, folder, chooser.there] as const),
  );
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
  const workspace = catalog.workspaces.get(main);
  if (
    wanted.tools.length &&
    main !== root &&
    workspace &&
    !wanted.tools.some(
      (id) => workspace.handles[id] || catalog.errors.includes(id),
    )
  )
    return refuse(
      409,
      `Only the tool that you remove has the workspace ${project.workspaceName} of this project. Keep that tool.${unchanged}`,
    );
  const { name = shortName(repository) } = isSame
    ? project
    : await services.checkTasks({ repository, tasks });
  const { catalog: listed, source } = missing.length
    ? await register(
        everyTool,
        services.orchestrators,
        root,
        missing.map((t) => t.id),
      )
    : { catalog, source: folder.source };
  // A tool can have the folder and not its main checkout, where this project works.
  const there = listed.workspaces.get(root);
  if (
    wanted.tools.length &&
    main === root &&
    source &&
    !wanted.tools.some((id) => there?.handles[id] || listed.errors.includes(id))
  )
    await openMain(
      services.orchestrators.filter((o) => wanted.tools.includes(o.id)),
      source,
      everyTool,
    );
  const base =
    movesCode && isAlone ? await services.git.localDefault(root) : undefined;
  // What happened meanwhile counts, and nothing below waits.
  const now = find();
  if (!now) return refuse(404, notInDucky);
  const late = heldNow();
  if (late) return refuse(409, late);
  if (
    !sameSource(now.tasks, project.tasks) ||
    now.repository !== project.repository ||
    others()
  )
    return refuse(
      409,
      "This project changed meanwhile. Open its services again." + unchanged,
    );
  const place = { base, repository };
  const changed = {
    ...{ ...now, name, tasks, repository },
    services: chosenFor(now, place, wanted),
  };
  projects.rebind(changed);
  if (movesCode)
    for (const other of together())
      if (other.id !== projectId)
        projects.rebind({
          ...{ ...other, repository },
          services: chosenFor(other, place, { tasks: other.tasks }),
        });
  return ok({ project: changed });
}

export function pauseService(
  { projects }: Pick<Context, "projects">,
  { paused, projectId, role }: PauseRequest,
): Answer {
  const project = projects.list().find((p) => p.id === projectId);
  if (!project) return refuse(404, notInDucky);
  const service = project.services[role];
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
