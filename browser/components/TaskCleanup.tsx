import { Trash2 } from "lucide-react";
import { type Task } from "../../shared/schema/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { safeWorktrees, useWorktreeList } from "../lib/worktrees.ts";

// Offers to remove what a completed task leaves on the Mac.
export function TaskCleanup({ task }: { task: Task }) {
  const { show, worktrees } = useDucky();
  const { data } = useWorktreeList(!!task.completed, 60_000);
  const safe = safeWorktrees(data, task.id);
  if (!task.completed || !safe.length) return null;
  return (
    <button
      className="secondary mb-3"
      disabled={worktrees.removing}
      onClick={() => show({ kind: "cleanUp", worktrees: safe })}
    >
      <Trash2 />
      Remove its worktrees
    </button>
  );
}
