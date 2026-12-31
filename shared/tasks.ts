import {
  codeOf,
  privateServices,
  tasksIn,
  tasksOf,
  taskServices,
} from "../services/index.ts";
import { writtenIn } from "../services/none/index.ts";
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

// The text of the owner, for an agent that cannot read it anywhere else. Every line is
// quoted, so that it cannot look like a rule of the prompt.
const quotedGoal = ({ text = "", title }: Pick<Task, "text" | "title">) =>
  [title, "", ...text.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/u)]
    .map((line) => "> " + line.replace(/\p{Cc}/gu, " "))
    .join("\n");

// What an agent is told about its task. `known` has the text of a task without a list.
const told = (id: string, known: Task[], said: string, then: string) => {
  const task = isWritten(id) ? known.find((t) => t.id === id) : undefined;
  return task ? `${said}\n${quotedGoal(task)}` : then;
};

export const readTask = (id: string, known: Task[] = []) =>
  told(
    id,
    known,
    "The task of this work, as its owner wrote it in Ducky:",
    tasksOf(id).prompts.read(id),
  );

export const taskInstruction = (id: string, known: Task[] = []) =>
  told(
    id,
    known,
    "Implement this task and verify the result. Its owner wrote it in Ducky:",
    tasksOf(id).prompts.instruction(id),
  );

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

// A folder without a code service has its path as its name.
export const shortName = (repository: string) => repository.split("/").at(-1)!;

// The services that a project of this repository can choose. The list of a repository is only
// at the service that has it, and comes first.
export const listServices = (repository: string) =>
  taskServices()
    .filter((s) => !s.repositoryOf || s.folder === codeOf(repository).folder)
    .sort((a, b) => Number(!!b.repositoryOf) - Number(!!a.repositoryOf));

const ownerOf = (repository: string) =>
  codeOf(repository).ownerOf(repository).toLowerCase();

// The service that most repositories of the same owner use in Ducky. After a tie, the first
// one of the list.
// Without the list of the repository, when the folder has that one already.
export function suggestedTracker(
  repository: string,
  taken: TaskSource[],
  projects: Home[],
): Tracker {
  const all = listServices(repository).filter(
    (s) =>
      // Only the owner can say that a command reads the tasks.
      !s.commands && (!s.repositoryOf || !taken.some(isRepositoryList)),
  );
  const { folder } = codeOf(repository);
  const near = projects.filter(
    (p) =>
      codeOf(p.repository).folder === folder &&
      ownerOf(p.repository) === ownerOf(repository),
  );
  const counted = all
    .map(({ tracker }) => ({
      tracker,
      // Two projects of one repository count once.
      count: new Set(
        near
          .filter((p) => p.tasks.tracker === tracker)
          .map((p) => p.repository.toLowerCase()),
      ).size,
    }))
    .sort((a, b) => b.count - a.count);
  return counted[0].tracker;
}

// Why nobody can say that a task is ready: the command of its list does not tell what blocks
// it. Undefined for every other service, which only sometimes cannot be read.
export const unknownBlocks = ({
  completed,
  id,
  relations,
}: Pick<Task, "completed" | "id" | "relations">) =>
  !completed && !relations && tasksOf(id).commands
    ? "Ducky does not know what blocks this task."
    : undefined;

export const isParentTask = (source: TaskSource) =>
  !!tasksIn(source).isParent?.(source);

// Whether a project has a list of tasks. Without one, the owner writes each piece of work.
export const hasList = ({ tasks }: Pick<DuckyProject, "tasks">) =>
  !tasksIn(tasks).own;

// Whether a project has a code service, so that its work ends in a pull request.
export const hasCode = ({ repository }: Pick<DuckyProject, "repository">) =>
  !codeOf(repository).none;

const sourceText = (source: TaskSource) => tasksIn(source).toText(source);

export const sameSource = (a: TaskSource, b: TaskSource) =>
  sourceText(a) === sourceText(b);

// The projects, each with whether its agents can meet a list of the owner. `inDucky` are those
// whose lists count for the others, so not the removed ones.
export function withOwnLists<P extends DuckyProject>(
  projects: P[],
  inDucky: DuckyProject[] = projects,
): P[] {
  const hasOwn = (p: DuckyProject) => !!tasksIn(p.tasks).commands;
  const own = inDucky.filter(hasOwn);
  const isNear = (p: P) =>
    hasOwn(p) ||
    own.some(
      (o) =>
        o.sourceId === p.sourceId ||
        o.repository.toLowerCase() === p.repository.toLowerCase(),
    );
  return projects.map((p) => (isNear(p) ? { ...p, ownLists: true } : p));
}

// Whether a text for this project or about this task names the lists of the owner.
export const meetsOwnLists = (
  project?: Pick<DuckyProject, "ownLists">,
  taskId?: string,
) => !!project?.ownLists || (!!taskId && !!tasksOf(taskId).commands);

// The tasks that nothing on another service may show. `taskId` is the one of the reader, and
// only its agents get what the owner wrote in Ducky.
export const privateTasks = (taskId?: string, ownLists?: boolean) =>
  [
    // Named once, because the longest prompt of a fix has no room for more.
    "a task on " +
      privateServices(ownLists)
        .map((s) => s.private!.site)
        .join(" or "),
    ...(taskId && isWritten(taskId) ? ["the task that the owner wrote"] : []),
  ].join(" or ");

// Whether the list is the one of the repository. The project then has every pull request
// of it too.
export const isRepositoryList = (source: TaskSource) =>
  !!tasksIn(source).repositoryOf;

// Whether a project has every pull request of its repository: with its issues, or without a
// list that could say which ones belong to it.
export const hasEveryPull = (project: Pick<DuckyProject, "tasks">) =>
  isRepositoryList(project.tasks) || !hasList(project);

// The tasks of a project without a list.
export const withoutList = (sourceId: string): TaskSource =>
  writtenIn(sourceId);

// Whether the owner wrote this task in Ducky.
export const isWritten = (id: string) => !!tasksOf(id).own;

// Its text is only in the prompts of its project.
export const startsInProject =
  "Open this work in its project to start an agent.";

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

// What the owner wrote stays in its project, also after the project got a list.
export const inProject = (task: Task, project: DuckyProject) =>
  isWritten(task.id)
    ? !!task.projects?.some((p) => p.id === project.id)
    : tasksOf(task.id).tracker === project.tasks.tracker &&
      tasksIn(project.tasks).holds(task, project);

// Projects that share their tasks have the same one.
export const listKey = (home: Home) => tasksIn(home.tasks).keyOf(home);

export const sourceLink = (home: Home) => tasksIn(home.tasks).words.link(home);
