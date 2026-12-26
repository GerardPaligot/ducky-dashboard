import { Trash2 } from "lucide-react";
import { type Task } from "../../shared/schema/tasks.ts";
import { remote } from "../lib/connection.ts";
import { worktreeHash } from "../lib/navigation.ts";
import { readyWorktrees, useWorktreeList } from "../lib/worktrees.ts";

// Offers to remove what a completed task leaves on this Mac.
export function TaskCleanup({ task }: { task: Task }) {
  const { data } = useWorktreeList(!!task.completed && !remote, 60_000);
  if (!task.completed || remote || !readyWorktrees(data, task.id).length)
    return null;
  return (
    <button
      className="secondary mb-3"
      onClick={() => {
        // In the history, so Back returns to the task.
        location.hash = worktreeHash(task.id);
        document.querySelector("main")?.scrollTo(0, 0);
      }}
    >
      <Trash2 />
      Remove its worktrees
    </button>
  );
}
