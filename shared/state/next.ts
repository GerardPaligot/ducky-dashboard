import { orchestratorId } from "../schema/tools.ts";
import { codePlaces } from "./labels.ts";
import { taskServices } from "../../services/index.ts";
import { taskPRs } from "../links.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Task } from "../schema/tasks.ts";
import { clickOn } from "./clicked.ts";
import { isPart } from "./splits.ts";
import { roadmapsOf, takenTasks } from "./steps.ts";
import { blockers, taskState } from "./work.ts";

export type Suggestion = { task: Task; reason: string; overdue: boolean };

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// How many days are left. Both sides are days in UTC, where each has 24 hours,
// so a change of the clocks does not move one.
const daysLeft = (due: string, now: Date) =>
  (Date.parse(due) -
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) /
  86400000;

function dueReason(left: number) {
  if (left < 0) return "Overdue by " + count(-left, "day");
  if (left === 0) return "Due today";
  return left === 1 ? "Due tomorrow" : "Due in " + count(left, "day");
}

// Ducky could not read something about the task, and nothing that it knows keeps
// the task from starting.
function mayBeReady(task: Task, data: Snapshot, busy: Set<string>) {
  const started =
    busy.has(task.id) ||
    taskPRs(task.id, data).length > 0 ||
    (!!task.prUrls?.length && !task.prsUnchecked);
  const blocked = blockers(task);
  if (started || blocked?.open.length || task.openSubtasks) return false;
  return (
    !task.relations ||
    !!blocked ||
    task.openSubtasks === undefined ||
    !!task.prsUnchecked
  );
}

// The tasks to start first, and why.
export function upNext(data: Snapshot, busy: Set<string>, now = new Date()) {
  // The server marks the other tasks, so these are the owner's in linked projects. One with
  // a click is not free, such as one whose agent starts.
  const open = data.tasks.filter(
    (t) =>
      !t.linkedOnly &&
      !t.completed &&
      // Only its split starts a sub task that Ducky has.
      !isPart(t) &&
      !clickOn(["Task:" + t.id], data),
  );
  const inState = (kind: "ready" | "blocked") =>
    open.filter((t) => taskState(t, data, busy)?.kind === kind);
  const ready = inState("ready")
    .filter((t) => t.openSubtasks === 0)
    .map((task) => ({
      task,
      left: task.due ? daysLeft(task.due, now) : undefined,
      unblocks:
        task.relations?.blocking.tasks.filter((t) => !t.completed).length ?? 0,
    }))
    .sort(
      (a, b) =>
        (a.left ?? Number.MAX_VALUE) - (b.left ?? Number.MAX_VALUE) ||
        b.unblocks - a.unblocks,
    )
    .map(({ task, left, unblocks }): Suggestion => ({
      task,
      reason:
        [
          ...(left === undefined ? [] : [dueReason(left)]),
          ...(unblocks ? ["Unblocks " + count(unblocks, "task")] : []),
        ].join(" · ") || "Next in its project",
      overdue: left !== undefined && left < 0,
    }));
  const places = [...orchestratorId.options, ...codePlaces()];
  places.push(...taskServices().map((s) => s.errors));
  return {
    ready,
    blocked: inState("blocked").length,
    incomplete:
      places.some((place) => data.errors[place]) ||
      open.some((t) => mayBeReady(t, data, busy)),
  };
}

// Those that no plan of the project has.
export function freeIn(
  ready: Suggestion[],
  projectId: string,
  overview: Snapshot,
) {
  const taken = takenTasks(roadmapsOf(projectId, overview));
  return ready.filter(({ task }) => !taken.has(task.id));
}
