import { Trash2 } from "lucide-react";
import { type Task } from "../../shared/schema/tasks.ts";
import { remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { safeWorktrees, useWorktreeList } from "../lib/worktrees.ts";

// Offers to remove what a completed task leaves on this Mac.
export function TaskCleanup({ task }: { task: Task }) {
  const { show, worktrees } = useDucky();
  const { data } = useWorktreeList(!!task.completed && !remote, 60_000);
  const safe = safeWorktrees(data, task.id);
  if (!task.completed || remote || !safe.length) return null;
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
