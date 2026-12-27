import { repositoryOf, taskPRs } from "../../../shared/links.ts";
import {
  type DuckyProject,
  type ProjectRequest,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { orchestratorId } from "../../../shared/schema/tools.ts";
import { type AsanaSource } from "../../../shared/schema/tasks.ts";
import {
  inProject,
  isParentTask,
  sameSource,
  shortName,
} from "../../../shared/tasks.ts";
import { folders } from "../data/folders.ts";
import { asanaProjects, pantry, parentTasks, tools } from "../data/projects.ts";
import { privacySubtasks, shortcuts } from "../data/tasks.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { withChats } from "./chats.ts";

function search(term: string): AsanaSource[] {
  const id = term.match(/\/(?:task|project)\/(\d+)\/?$/)?.[1] ?? term;
  const parent = parentTasks.find((p) => p.id === id);
  if (parent) return [{ id, name: parent.name, asanaKind: "task" }];
  return asanaProjects
    .filter(
      (p) => p.name.toLowerCase().includes(term.toLowerCase()) || p.id === id,
    )
    .map((p) => ({ ...p, asanaKind: "project" }));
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
  const children = tasks.filter((t) => parent?.children.includes(t.id));
  return parent?.id === "9001"
    ? children.toSpliced(1, 0, ...privacySubtasks)
    : children;
}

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
      outage: sources?.find((s) => s.id === project.sourceId)?.outage,
    })),
    agents: data.agents.map((agent) =>
      agent.orchestrator === silent ? { ...agent, reusable: false } : agent,
    ),
  };
}

function view(project: DuckyProject): Snapshot {
  const data = withChats(withOutage(read()));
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
    tasks,
    prs: data.prs.filter(
      (p) =>
        repositoryOf(p.url) === project.repository &&
        (project.tasks.tracker === "github" ||
          tasks.some((t) => taskPRs(t.id, data).includes(p))),
    ),
    issues: [],
    errors: data.errors,
  };
}

// What the agent tools know of the checkouts that are not in Ducky.
let others = [pantry, tools];

export const checkouts = () => [...read().sources!, ...others];

// Puts a folder in Ducky, and in the tools that miss it.
function add({ sourceId, orchestrators }: ProjectRequest) {
  const source: SourceProject = checkouts().find((p) => p.id === sourceId) ?? {
    id: sourceId,
    name: sourceId.split("/").at(-1)!,
    repository: folders.find((f) => f.id === sourceId)!.repository,
    canStart: false,
    orchestrators: [],
    workspaceCount: 0,
    workspaces: [],
  };
  others = others.filter((p) => p.id !== sourceId);
  change((old) => ({
    ...old,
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
// Its stars do not.
function remove(sourceId: string) {
  others.push(...read().sources!.filter((p) => p.id === sourceId));
  change((old) => ({
    ...old,
    sources: old.sources!.filter((p) => p.id !== sourceId),
    starred: old.starred?.filter(
      (id) =>
        !old.projects!.some((p) => p.id === id && p.sourceId === sourceId),
    ),
  }));
}

// Links tasks to a workspace, and makes the workspace when it is a new one.
function link(
  request: Extract<ProjectRequest, { tasks: unknown }>,
): DuckyProject {
  const { sourceId, tasks } = request;
  const linked = read().projects!.find(
    (p) => p.sourceId === sourceId && sameSource(p.tasks, tasks),
  );
  if (linked) return linked;
  const source = read().sources!.find((p) => p.id === sourceId)!;
  const existing =
    "workspaceId" in request &&
    source.workspaces.find((w) => w.id === request.workspaceId);
  const workspace =
    existing ||
    ("workspaceId" in request
      ? { id: sourceId, name: "Main checkout" }
      : { id: crypto.randomUUID(), name: request.workspaceName });
  const project: DuckyProject = {
    id: crypto.randomUUID(),
    sourceId,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    tasks,
    name:
      tasks.tracker === "asana"
        ? search(tasks.id)[0].name
        : shortName(source.repository!),
    repository: source.repository!,
  };
  change((old) => ({
    ...old,
    projects: [...old.projects!, project],
    sources: old.sources!.map((p) =>
      p.id === sourceId && !existing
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

export const projects: Route[] = [
  {
    method: "GET",
    path: "/api/asana-projects",
    answer: ({ query }) => ({ projects: search(query.get("q")!) }),
  },
  {
    method: "GET",
    path: "/api/projects/:id",
    answer: ({ params }) => view(projectOf(params.id)),
  },
  {
    method: "POST",
    path: "/api/projects",
    answer({ value }: Call<ProjectRequest>) {
      add(value);
      if ("tasks" in value) return { project: link(value) };
    },
  },
  {
    method: "POST",
    path: "/api/projects/remove",
    answer: ({ value }: Call<{ sourceId: string }>) => remove(value.sourceId),
  },
];
