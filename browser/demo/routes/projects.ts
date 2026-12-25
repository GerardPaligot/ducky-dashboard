import { repositoryOf, taskPRs } from "../../../shared/links.ts";
import {
  type DuckyProject,
  type ProjectRequest,
} from "../../../shared/schema/projects.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { type AsanaSource } from "../../../shared/schema/tasks.ts";
import { isParentTask, shortName } from "../../../shared/tasks.ts";
import { inProject } from "../../lib/work.ts";
import { asanaProjects, parentTasks } from "../data/projects.ts";
import { privacySubtasks, shortcuts } from "../data/tasks.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";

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

function view(project: DuckyProject): Snapshot {
  const data = read();
  const tasks = tasksOf(project);
  const assignments = data.assignments?.filter(
    (a) => a.projectId === project.id,
  );
  return {
    projects: [project],
    assignments,
    kept: data.kept,
    agents: data.agents.filter(
      (a) =>
        a.workspace?.id === project.workspaceId ||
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
    errors: {},
  };
}

// Links tasks to a workspace, and makes the workspace when it is a new one.
function link(request: ProjectRequest): DuckyProject {
  const { sourceId, tasks } = request;
  const source = read().sources!.find((p) => p.id === sourceId)!;
  const existing =
    "workspaceId" in request &&
    source.workspaces.find((w) => w.id === request.workspaceId);
  const workspace = existing || {
    id: crypto.randomUUID(),
    name: "workspaceName" in request ? request.workspaceName : "",
  };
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
    answer: ({ value }: Call<ProjectRequest>) => ({ project: link(value) }),
  },
  {
    method: "POST",
    path: "/api/selection",
    answer({ value: { ids } }: Call<{ ids: string[] }>) {
      change((old) => ({
        ...old,
        sources: old.sources!.map((p) => ({
          ...p,
          enabled: ids.includes(p.id),
        })),
      }));
    },
  },
];
