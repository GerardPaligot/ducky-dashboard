import { plansAfter } from "./planned.ts";
import { counted, joined, type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { stateLabel, taskEntry, taskState } from "./work.ts";

// Its parent and its subtasks.
export const familyOf = ({ task, view }: Subject) =>
  task
    ? view.tasks.filter((t) => t.parentId === task.id || t.id === task.parentId)
    : [];

export function tasksLine(subject: Subject): Said {
  const { busy, overview, task, view } = subject;
  if (!task) return;
  const { blockedBy, blocking } = task.relations ?? {};
  const state = taskState(task, view, busy);
  const blocked = state?.kind === "blocked" ? state.count : 0;
  const all = [blockedBy, blocking].reduce(
    (sum, r) => sum + (r ? r.tasks.length + r.unchecked : 0),
    familyOf(subject).length,
  );
  const after = plansAfter(taskEntry(task), overview).length;
  const others = all - blocked;
  const result = joined([
    !!blocked && stateLabel(state!),
    !!others && (blocked ? `${others} more` : counted(others, "linked task")),
    !!after &&
      (after === 1 ? "1 agent starts" : `${after} agents start`) + " after it",
  ]);
  return result ? { result, tone: blocked ? "waiting" : undefined } : undefined;
}
