import { Trash2 } from "lucide-react";
import { type Task } from "../../shared/schema/tasks.ts";
import { worktreeHash } from "../lib/navigation.ts";
import { readyWorktrees, useWorktreeList } from "../lib/worktrees.ts";

// Offers to remove what a completed task leaves on the Mac.
export function TaskCleanup({ task }: { task: Task }) {
  const { data } = useWorktreeList(!!task.completed, 60_000);
  const place = { taskId: task.id };
  if (!task.completed || !readyWorktrees(data, place).length) return null;
  return (
    <button
      className="secondary mb-3"
      onClick={() => {
        // In the history, so Back returns to the task.
        location.hash = worktreeHash(place);
        document.querySelector("main")?.scrollTo(0, 0);
      }}
    >
      <Trash2 />
      Remove its worktrees
    </button>
  );
}
