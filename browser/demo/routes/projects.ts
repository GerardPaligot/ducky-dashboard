import { choiceOf } from "../../../shared/blocked.ts";
import { forOverview } from "../../../shared/history.ts";
import { repositoryOf, taskPRs } from "../../../shared/links.ts";
import {
  type DuckyProject,
  type ProjectRequest,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import {
  type PauseRequest,
  type ServicesRequest,
} from "../../../shared/schema/services.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { orchestratorId } from "../../../shared/schema/tools.ts";
import {
  type FoundList,
  type Task,
  type TaskSource,
} from "../../../shared/schema/tasks.ts";
import {
  hasCode,
  hasList,
  inProject,
  isParentTask,
  isRepositoryList,
  isWritten,
  sameSource,
  shortName,
} from "../../../shared/tasks.ts";
import { tasksIn } from "../../../services/index.ts";
import { folderRepository } from "../../../services/none/index.ts";
import { foldersThere } from "../data/computers.ts";
import { folders as here } from "../data/folders.ts";
import { asanaProjects, pantry, parentTasks, tools } from "../data/projects.ts";
import { privacySubtasks, shortcuts } from "../data/tasks.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { withChats } from "./chats.ts";
import { withTalks } from "./talks.ts";
import { usesTool, withServices } from "../../../shared/services.ts";

const folders = [...here, ...foldersThere];

function search(term: string): FoundList[] {
  const id = term.match(/\/(?:task|project)\/(\d+)\/?$/)?.[1] ?? term;
  const parent = parentTasks.find((p) => p.id === id);
  if (parent) return [{ id, name: parent.name, kind: "task" }];
  return asanaProjects
    .filter(
      (p) => p.name.toLowerCase().includes(term.toLowerCase()) || p.id === id,
    )
    .map((p) => ({ ...p, kind: "project" }));
}

export function projectOf(id: string) {
  const project = read().projects!.find((p) => p.id === id);
  if (!project) throw new Refusal(404, "This project is not available.");
  return project;
}

export function tasksOf(project: DuckyProject) {
  const { tasks } = read();
  const source = project.tasks;
  if (source.tracker === "github" || !isParentTask(source))
    return [
      ...tasks.filter((t) => inProject(t, project)),
      ...(source.tracker === "asana" && source.id === "200" ? shortcuts : []),
    ];
  const parent = parentTasks.find((p) => p.id === source.id);
  const children = tasks.filter(
    (t) =>
      parent?.children.includes(t.id) ||
      (isWritten(t.id) && inProject(t, project)),
  );
  return parent?.id === "9001"
    ? children.toSpliced(1, 0, ...privacySubtasks)
    : children;
}

// `known` are the tasks where the server finds the subtasks.
export const withSubtasks = (tasks: Task[], known: Task[]): Task[] =>
  tasks.map((t) => ({
    ...t,
    openSubtasks: known.filter((s) => s.parentId === t.id && !s.completed)
      .length,
  }));

const silent = "paseo";

// Makes Paseo stop answering in the demo, or answer again.
export const toggleOutage = () =>
  change((old) => {
    if (old.errors[silent]) {
      const { [silent]: _, ...errors } = old.errors;
      return { ...old, errors };
    }
    stoppedAt = new Date().toISOString();
    const reason = "Check the local Paseo daemon and CLI.";
    return { ...old, errors: { ...old.errors, [silent]: reason } };
  });

let stoppedAt = "";

// What the server says about the checkouts, the projects and the agents of a tool
// that does not answer.
export function withOutage(data: Snapshot): Snapshot {
  if (!data.errors[silent]) return data;
  const sources = data.sources?.map((source) => {
    if (!source.orchestrators.includes(silent)) return source;
    const orchestrators = source.orchestrators.filter((id) => id !== silent);
    return {
      ...source,
      orchestrators,
      outage: {
        reason: "Paseo did not answer.",
        readAt: stoppedAt,
        blocked: !orchestrators.length,
      },
    };
  });
  return {
    ...data,
    sources,
    projects: data.projects?.map((project) => ({
      ...project,
      outage: usesTool(project, silent)
        ? sources?.find((s) => s.id === project.sourceId)?.outage
        : undefined,
    })),
    agents: data.agents.map((agent) =>
      agent.orchestrator === silent ? { ...agent, reusable: false } : agent,
    ),
  };
}

export function view(project: DuckyProject): Snapshot {
  const data = withTalks(withChats(withOutage(read())));
  const tasks = tasksOf(project);
  const assignments = data.assignments?.filter(
    (a) => a.projectId === project.id,
  );
  return {
    projects: data.projects?.filter((p) => p.id === project.id),
    assignments,
    agents: data.agents.filter((a) =>
      a.chat
        ? a.chat === project.id
        : a.workspace?.id === project.workspaceId ||
          assignments?.some((assignment) => assignment.agentId === a.id),
    ),
    tasks: withSubtasks(tasks, [...new Set([...data.tasks, ...tasks])]),
    prs: data.prs.filter(
      (p) =>
        repositoryOf(p.url) === project.repository &&
        (project.tasks.tracker === "github" ||
          tasks.some((t) => taskPRs(t.id, data).includes(p))),
    ),
    errors: data.errors,
  };
}

// What the agent tools know of the checkouts that are not in Ducky.
let others = [pantry, tools];

export const checkouts = () => [...read().sources!, ...others];

// The owner answers a blocked agent of a new project, until they choose something else.
function withFirst({ sources, workflows }: Snapshot, sourceId: string) {
  const answering = workflows?.answering ?? [];
  return !workflows ||
    sources!.some((p) => p.id === sourceId) ||
    choiceOf(answering, sourceId)
    ? workflows
    : {
        ...workflows,
        answering: [
          ...answering,
          { sourceId, by: "you" as const, first: true as const },
        ],
      };
}

// Puts a folder in Ducky, and in the tools that miss it.
function add({ sourceId, orchestrators }: ProjectRequest) {
  const source: SourceProject = checkouts().find((p) => p.id === sourceId) ?? {
    id: sourceId,
    name: sourceId.split("/").at(-1)!,
    repository: folders.find((f) => f.id === sourceId)!.repository,
    orchestrators: [],
    workspaceCount: 0,
    workspaces: [],
  };
  others = others.filter((p) => p.id !== sourceId);
  change((old) => ({
    ...old,
    workflows: withFirst(old, sourceId),
    sources: [
      ...old.sources!.filter((p) => p.id !== sourceId),
      {
        ...source,
        orchestrators: orchestratorId.options.filter(
          (id) =>
            source.orchestrators.includes(id) || orchestrators.includes(id),
        ),
      },
    ].sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

// Its links, bots and workflow stay, so they are back when its folder is added again.
// Its stars do not, and it does not follow My team any more.
function remove(sourceId: string) {
  others.push(...read().sources!.filter((p) => p.id === sourceId));
  change((old) => ({
    ...old,
    follows: old.follows?.filter((f) => f.sourceId !== sourceId),
    sources: old.sources!.filter((p) => p.id !== sourceId),
    starred: old.starred?.filter(
      (id) =>
        !old.projects!.some((p) => p.id === id && p.sourceId === sourceId),
    ),
  }));
}

const unchanged = " Nothing was changed.";

export const noOrigin =
  "This repository has no GitHub origin. Set the remote origin to its GitHub address, or choose None for Code.";

// The repository of a project after a choice of code.
function repositoryFor(sourceId: string, code?: "none") {
  if (code) return folderRepository(sourceId);
  const { repository } = checkouts().find((s) => s.id === sourceId) ??
    folders.find((f) => f.id === sourceId) ?? { repository: undefined };
  if (!repository) throw new Refusal(409, noOrigin + unchanged);
  return repository;
}

function checkTasks(repository: string, all: TaskSource[]) {
  const wrong = all.find(
    (tasks) => isRepositoryList(tasks) && !hasCode({ repository }),
  );
  if (wrong)
    throw new Refusal(
      409,
      `The tasks in ${tasksIn(wrong).label} need the code there too. Choose None or another service for Tasks.${unchanged}`,
    );
}

const nameOf = (tasks: TaskSource, repository: string) =>
  hasList({ tasks }) && tasks.id
    ? search(tasks.id)[0].name
    : shortName(repository);

type LinkRequest = Extract<ProjectRequest, { tasks: unknown }>;

// What the server refuses before it changes anything.
function checkLink({ agents, code, sourceId, tasks, ...rest }: LinkRequest) {
  checkTasks(repositoryFor(sourceId, code), [tasks]);
  const { projects, sources } = read();
  const isAdded = sources!.some((s) => s.id === sourceId);
  const own = projects!.filter((p) => p.sourceId === sourceId);
  const linked = own.find((p) => sameSource(p.tasks, tasks));
  if (own.some((p) => hasCode(p) === !!code && (p !== linked || isAdded)))
    throw new Refusal(
      409,
      "Code is one choice for the whole folder, and another choice is in use. Change it in the services of its project." +
        unchanged,
    );
  if (!agents || linked) return;
  if (!("workspaceId" in rest) || rest.workspaceId !== sourceId)
    throw new Refusal(
      400,
      "A project without an agent tool uses the main checkout of its folder.",
    );
  if (own.some((p) => p.workspaceId === sourceId))
    throw new Refusal(409, "This workspace already has a project.");
}

// Links tasks to a workspace, and makes the workspace when it is a new one.
function link(request: LinkRequest): DuckyProject {
  const { agents, code, orchestrators, sourceId, tasks } = request;
  const chosen = {
    agents: {
      tools: agents || orchestrators.length ? orchestrators : undefined,
    },
  };
  const linked = read().projects!.find(
    (p) => p.sourceId === sourceId && sameSource(p.tasks, tasks),
  );
  if (linked) {
    const project = {
      ...linked,
      services: { ...linked.services, ...chosen },
    };
    save(project);
    return project;
  }
  const repository = repositoryFor(sourceId, code);
  const source = read().sources!.find((p) => p.id === sourceId)!;
  const existing =
    "workspaceId" in request &&
    source.workspaces.find((w) => w.id === request.workspaceId);
  const workspace =
    existing ||
    ("workspaceId" in request
      ? { id: sourceId, name: "Main checkout" }
      : { id: crypto.randomUUID(), name: request.workspaceName });
  const project: DuckyProject = withServices(
    {
      id: crypto.randomUUID(),
      sourceId,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      ...{ tasks, repository },
      name: nameOf(tasks, repository),
    },
    chosen,
  );
  change((old) => ({
    ...old,
    projects: [...old.projects!, project],
    sources: old.sources!.map((p) =>
      // Only a tool has workspaces.
      p.id === sourceId && !existing && !agents
        ? {
            ...p,
            workspaceCount: p.workspaceCount + 1,
            workspaces: [...p.workspaces, workspace],
          }
        : p,
    ),
  }));
  return project;
}

const save = (project: DuckyProject) =>
  change((old) => ({
    ...old,
    projects: old.projects!.map((p) => (p.id === project.id ? project : p)),
  }));

// Refuses while Ducky works on what needs the task list or the code of these projects.
function checkHeld(ids: string[], needs: "code" | "tasks") {
  const { plans, workflows } = read();
  const isFree = (taskId?: string) =>
    needs === "tasks" && !!taskId && isWritten(taskId);
  const held = [
    ...plans!.list
      .filter(
        ({ request: { projectId, taskId } }) =>
          ids.includes(projectId) && !isFree(taskId),
      )
      .map((p) => `the planned agent of “${p.title}”`),
    ...workflows!.runs
      .filter(
        (r) =>
          ids.includes(r.projectId) &&
          !r.dismissed &&
          r.state.kind !== "stopped" &&
          !isFree(r.taskId) &&
          !(needs === "code" && r.local?.stays),
      )
      .map((r) => `the workflow of “${r.title}”`),
  ];
  if (held.length)
    throw new Refusal(
      409,
      `${needs === "code" ? "Code" : "The task list"} cannot change while Ducky works on it. End this first: ${held.join(", ")}.${unchanged}`,
    );
}

function changeServices(request: ServicesRequest) {
  const { code, projectId, tasks, tools } = request;
  const project = projectOf(projectId);
  const { services, sourceId } = project;
  const others = read().projects!.filter(
    (p) => p.sourceId === sourceId && p.id !== projectId,
  );
  const isSame = sameSource(project.tasks, tasks);
  const movesCode = hasCode(project) === !!code;
  if (!isSame) checkHeld([projectId], "tasks");
  if (movesCode) checkHeld([projectId, ...others.map((p) => p.id)], "code");
  if (others.some((p) => sameSource(p.tasks, tasks)))
    throw new Refusal(
      409,
      "Another project of this folder already has these tasks. Choose others." +
        unchanged,
    );
  const repository = movesCode
    ? repositoryFor(sourceId, code)
    : project.repository;
  checkTasks(repository, [tasks, ...others.map((p) => p.tasks)]);
  add({ sourceId, orchestrators: tools });
  save({
    ...{ ...project, repository, tasks },
    name: isSame ? project.name : nameOf(tasks, repository),
    services: {
      ...services,
      agents: { tools },
      tasks: { source: tasks },
      code: movesCode ? { repository } : services.code,
    },
  });
  // The projects of a folder share their worktrees, so they have the same code.
  if (movesCode)
    for (const other of others)
      save({
        ...{ ...other, repository },
        services: { ...other.services, code: { repository } },
      });
}

export const projects: Route[] = [
  {
    method: "GET",
    path: "/api/task-lists",
    answer: ({ query }) => ({ lists: search(query.get("q")!) }),
  },
  {
    method: "GET",
    path: "/api/task-places",
    answer: () => ({
      places: [{ id: "1", name: "Sample" }],
      ...{ chosen: "1", fixed: true },
    }),
  },
  // There is only one, so the form does not ask.
  { method: "POST", path: "/api/task-places", answer: () => {} },
  {
    method: "GET",
    path: "/api/projects/:id",
    answer: ({ params }) => forOverview(view(projectOf(params.id))),
  },
  {
    method: "POST",
    path: "/api/projects",
    answer({ value }: Call<ProjectRequest>) {
      if ("tasks" in value) {
        checkLink(value);
        add(value);
        return { project: link(value) };
      }
      add(value);
    },
  },
  {
    method: "POST",
    path: "/api/projects/pause",
    answer({ value: { paused, projectId, role } }: Call<PauseRequest>) {
      const project = projectOf(projectId);
      const service = project.services[role];
      const pausedAt = paused ? new Date().toISOString() : undefined;
      save({
        ...project,
        services: { ...project.services, [role]: { ...service, pausedAt } },
      });
    },
  },
  {
    method: "POST",
    path: "/api/projects/remove",
    answer: ({ value }: Call<{ sourceId: string }>) => remove(value.sourceId),
  },
  {
    method: "POST",
    path: "/api/projects/services",
    answer: ({ value }: Call<ServicesRequest>) => changeServices(value),
  },
];
