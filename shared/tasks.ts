import { type DuckyProject } from "./schema/projects.ts";
import { taskId, type Task, type TaskSource } from "./schema/tasks.ts";

// Everything the pages, prompts and links say differently for each tracker.
export type Tracker = TaskSource["tracker"];

export const trackerNames: Record<Tracker, string> = {
  asana: "Asana",
  github: "GitHub",
};

// The key of a failed read in the snapshot. "github" is for pull requests.
export const taskErrors = { asana: "asana", github: "githubTasks" } as const;

export const trackerOf = (id: string): Tracker =>
  id.includes("#") ? "github" : "asana";

export const issueId = (repository: string, number: number) =>
  repository.toLowerCase() + "#" + number;

export const issueRepository = (id: string) =>
  trackerOf(id) === "github" ? id.split("#")[0] : undefined;

export const issueUrl = (id: string) =>
  "https://github.com/" + id.replace("#", "/issues/");

export function asanaReferences(text: string): string[] {
  const urls =
    /https:\/\/app\.asana\.com\/(?:\d+\/\d+\/(?:project\/\d+\/)?task\/|0\/\d+\/)(\d+)\b/gi;
  return [...new Set(Array.from(text.matchAll(urls), (match) => match[1]))];
}

export function issueReferences(text: string): string[] {
  const urls =
    /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)\b/gi;
  const ids = Array.from(text.matchAll(urls), ([, repository, number]) =>
    issueId(repository, Number(number)),
  );
  return [...new Set(ids)].filter((id) => taskId.safeParse(id).success);
}

export const taskReferences = (text: string) => [
  ...asanaReferences(text),
  ...issueReferences(text),
];

export const readTask = (id: string) =>
  trackerOf(id) === "asana"
    ? "Read Asana task " + id + " with asana-cli."
    : `Read GitHub issue ${issueUrl(id)} with gh.`;

export const taskInstruction = (id: string) =>
  trackerOf(id) === "asana"
    ? readTask(id)
    : `${readTask(id)}
If you open a pull request, put \`Fixes #${id.split("#")[1]}\` in its description.`;

export const taskLabel = (id: string) =>
  trackerOf(id) === "asana" ? "Asana " + id : id;

// For a task whose title is not known.
export const taskName = (id: string) =>
  trackerOf(id) === "asana" ? "Asana task #" + id : id;

// A task id holds a slash and a number sign when it is an issue.
export function taskFromPath(segment: string) {
  try {
    return taskId.safeParse(decodeURIComponent(segment)).data;
  } catch {
    return undefined;
  }
}

export const shortName = (repository: string) => repository.split("/")[1];

export const suggestedTracker = (repository: string): Tracker =>
  /^duckduckgo\//i.test(repository) ? "asana" : "github";

export const isParentTask = (source: TaskSource) =>
  source.tracker === "asana" && source.kind === "task";

export const sameSource = (a: TaskSource, b: TaskSource) =>
  a.tracker === "asana"
    ? b.tracker === "asana" && a.id === b.id && a.kind === b.kind
    : b.tracker === "github";

// Whether an issue is in the project's repository. An Asana id never is.
export const ownsIssue = (
  { tasks, repository }: Pick<DuckyProject, "tasks" | "repository">,
  id: string,
) =>
  tasks.tracker === "github" &&
  issueRepository(id) === repository.toLowerCase();

export const inProject = (task: Task, project: DuckyProject) =>
  project.tasks.tracker === "asana"
    ? [
        task.id,
        task.parentId,
        ...(task.projects ?? []).map((p) => p.id),
      ].includes(project.tasks.id)
    : ownsIssue(project, task.id);

// Projects that share their tasks have the same one.
export const listKey = ({
  tasks,
  repository,
}: Pick<DuckyProject, "tasks" | "repository">) =>
  tasks.tracker === "asana"
    ? tasks.kind + ":" + tasks.id
    : repository.toLowerCase();

export function sourceLink({
  tasks,
  repository,
}: Pick<DuckyProject, "tasks" | "repository">) {
  if (tasks.tracker === "github")
    return {
      label: "GitHub Issues",
      url: "https://github.com/" + repository + "/issues",
    };
  return tasks.kind === "task"
    ? {
        label: "Asana parent task",
        url: "https://app.asana.com/0/0/" + tasks.id,
      }
    : {
        label: "Asana project",
        url: "https://app.asana.com/0/" + tasks.id + "/list",
      };
}
