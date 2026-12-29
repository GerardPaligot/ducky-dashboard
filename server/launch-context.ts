import { type DuckyProject } from "../shared/schema/projects.ts";
import { taskContext } from "../shared/schema/tasks.ts";
import {
  inProject,
  isWritten,
  ownsTask,
  isRepositoryList,
} from "../shared/tasks.ts";
import { codeName, tasksIn, tasksOf } from "../services/index.ts";
import { Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { Paused } from "./sources/gate.ts";
import { explain } from "./sources/problems.ts";

export async function context(
  services: Services,
  project: DuckyProject,
  taskId: string,
  selected: number | "all" | null = "all",
  // For a page of a project that paused something. It shows what was read last.
  older = false,
) {
  const missing = { status: 404, error: "This task is not in this project." };
  const { errors, name } = tasksIn(project.tasks);
  const data = {
    ...(await services.readProjectSources(
      project.tasks,
      project.repository,
      older ? [taskId] : [],
      undefined,
      older,
    )),
  };
  const listed = data.tasks.some((t) => t.id === taskId && !t.linkedOnly);
  const unread = data.errors[errors];
  // Its ID can already say that it is in another place, without a read.
  const inRepository = isRepositoryList(project.tasks);
  if (
    !listed &&
    !isWritten(taskId) &&
    (tasksOf(taskId).tracker !== project.tasks.tracker ||
      (inRepository && !ownsTask(project, taskId)))
  )
    return missing;
  // A restricted task hides the whole list, so this one must not show alone.
  if (!listed && !inRepository && unread) return { status: 502, error: unread };
  const isHeld = !!project.services.tasks.pausedAt;
  const known = data.tasks.find((t) => t.id === taskId);
  if (isHeld && !known) throw new Paused("tasks");
  const task =
    isHeld && known
      ? known
      : await services
          .readTaskDetail(
            taskId,
            project.repository,
            listed ? undefined : project.tasks,
          )
          .catch((error: unknown) => {
            throw error instanceof Refusal
              ? error
              : new Refusal(
                  502,
                  "Ducky could not read this task. " + explain(name, error),
                );
          });
  if (task.id !== taskId) return missing;
  // The lists do not hold every task, so the task itself says where it belongs.
  if (!listed) {
    if (!inProject(task, project)) return missing;
    data.tasks = [
      ...data.tasks.filter((t) => t.id !== taskId),
      { ...task, linkedOnly: true },
    ];
  }
  const linked = selected
    ? await services.readTaskPRs(
        task,
        project.repository,
        data.prs,
        selected === "all" ? undefined : selected,
      )
    : { prs: [], problem: undefined };
  return {
    data,
    detail: taskContext.parse({ task, ...linked }),
    problem: linked.problem,
  };
}

export const unreadPull = (repository: string, problem = "") =>
  `Ducky could not read the pull request on ${codeName(repository)}. ${problem}`.trim();
