import { codeOf, tasksIn, tasksOf, taskServices } from "../services/index.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { taskId, type Task, type TaskSource } from "./schema/tasks.ts";

// What the pages, prompts and links ask about a task or a list, whatever its service.

type Home = Pick<DuckyProject, "repository" | "tasks">;

// The name of a service in a project.
export type Tracker = TaskSource["tracker"];

// Only for a task whose ID names its repository.
export const taskRepository = (id: string) => tasksOf(id).repositoryOf?.(id);

// The tasks that a text links, by their addresses.
export const taskReferences = (text: string) =>
  taskServices().flatMap((s) => s.references(text));

export const readTask = (id: string) => tasksOf(id).prompts.read(id);

export const taskInstruction = (id: string) =>
  tasksOf(id).prompts.instruction(id);

export const taskLabel = (id: string) => tasksOf(id).words.label(id);

// For a task whose title is not known.
export const taskName = (id: string) => tasksOf(id).words.name(id);

// Only for a task whose ID says it.
export const taskUrl = (id: string) => tasksOf(id).words.url?.(id);

// A task id can hold a slash and a number sign.
export function taskFromPath(segment: string) {
  try {
    return taskId.safeParse(decodeURIComponent(segment)).data;
  } catch {
    return undefined;
  }
}

export const shortName = (repository: string) => repository.split("/")[1];

// The services that a project of this repository can choose. The list of a repository is only
// at the service that has it, and comes first.
export const listServices = (repository: string) =>
  taskServices()
    .filter((s) => !s.repositoryOf || s.folder === codeOf(repository).folder)
    .sort((a, b) => Number(!!b.repositoryOf) - Number(!!a.repositoryOf));

// Without the list of the repository, when the folder has that one already.
export const suggestedTracker = (
  repository: string,
  taken: TaskSource[],
): Tracker => {
  const all = listServices(repository).filter(
    (s) => !s.repositoryOf || !taken.some(isRepositoryList),
  );
  return (all.find((s) => s.suits?.(repository)) ?? all[0]).tracker;
};

export const isParentTask = (source: TaskSource) =>
  !!tasksIn(source).isParent?.(source);

const sourceText = (source: TaskSource) => tasksIn(source).toText(source);

export const sameSource = (a: TaskSource, b: TaskSource) =>
  sourceText(a) === sourceText(b);

// Whether the list is the one of the repository. The project then has every pull request
// of it too.
export const isRepositoryList = (source: TaskSource) =>
  !!tasksIn(source).repositoryOf;

// The list of the issues of a repository, for what needs one before there is a project.
export function repositoryList() {
  const { fromText, idIn, prompts, source } = taskServices().find(
    (s) => s.idIn && s.prompts.create,
  )!;
  return {
    ...{ idIn: idIn!, create: prompts.create! },
    source: source.parse(fromText([])),
  };
}

// Whether a task is in the project's repository. Only an ID that names one can say it.
export const ownsTask = ({ tasks, repository }: Home, id: string) =>
  tasksOf(id).tracker === tasks.tracker &&
  taskRepository(id) === repository.toLowerCase();

export const inProject = (task: Task, project: DuckyProject) =>
  tasksOf(task.id).tracker === project.tasks.tracker &&
  tasksIn(project.tasks).holds(task, project);

// Projects that share their tasks have the same one.
export const listKey = (home: Home) => tasksIn(home.tasks).keyOf(home);

export const sourceLink = (home: Home) => tasksIn(home.tasks).words.link(home);
