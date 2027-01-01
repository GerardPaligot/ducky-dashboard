import { Trash2 } from "lucide-react";
import { type Task } from "../../shared/schema/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { readyIn, useWorktreeList } from "../lib/worktrees.ts";

// Offers to remove what a completed task leaves on the Mac.
export function TaskCleanup({ task }: { task: Task }) {
  const {
    data: overview,
    project: here,
    showWorktrees,
    task: onScreen,
    tasks,
  } = useDucky();
  const { data } = useWorktreeList(overview.projects, !!task.completed, 60_000);
  // A project can also show a task that is not its own.
  const isOwn = [onScreen, ...tasks].some((t) => t?.id === task.id);
  const { project, ready } = readyIn(
    data,
    { taskId: task.id },
    isOwn ? here : undefined,
  );
  if (!task.completed || !ready.length) return null;
  return (
    <button
      className="secondary"
      onClick={() => showWorktrees({ projectId: project?.id, taskId: task.id })}
    >
      <Trash2 />
      Remove its worktrees
    </button>
  );
}
