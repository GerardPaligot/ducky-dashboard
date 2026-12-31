import { type TaskEnd } from "../shared/schema/task-ends.ts";
import { tasksIn, tasksOf } from "../services/index.ts";
import { isWritten } from "../shared/tasks.ts";
import { type Stores } from "./storage/index.ts";

// Notes that the work on a task is over, once for each ID, so that Mark as done follows. This
// is the only code that adds an end. False when nothing was added: for a sub task, for each
// other service, and for a task of an earlier list of the project.
export function noteEnd(
  stores: Pick<Stores, "projects" | "taskEnds">,
  end: Pick<TaskEnd, "id" | "projectId" | "taskId" | "title">,
) {
  const { projectId, taskId } = end;
  if (isWritten(taskId)) return false;
  const project = stores.projects.list().find((p) => p.id === projectId);
  if (!project || !tasksIn(project.tasks).commands) return false;
  const { holds, tracker } = tasksOf(taskId);
  const task = { id: taskId, title: "", url: "", projects: [] };
  if (tracker !== project.tasks.tracker || !holds(task, project)) return false;
  return stores.taskEnds.add({
    ...{ ...end, createdAt: new Date().toISOString(), tries: 0 },
    state: { kind: "wanted" },
  });
}
