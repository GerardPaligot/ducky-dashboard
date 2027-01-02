import { tasksOf } from "../../services/index.ts";
import { isOver } from "../completions.ts";
import { type ShownTaskEnd, type TaskEndRequest } from "../schema/task-ends.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { live, type Subject } from "./stage-subject.ts";
import { type Entry, type QueueItem } from "./work.ts";

// What the page says about the end of a task whose list the owner reads with a command.

// Its key is the item of a click.
export const endEntry = (value: ShownTaskEnd): Entry => ({
  kind: "End",
  value,
});

const names: Record<ShownTaskEnd["state"]["kind"], [string, tone: string]> = {
  wanted: ["Marked as done soon", "running"],
  running: ["Marking as done", "running"],
  failed: ["Mark as done failed", "failed"],
  unknown: ["Ducky does not know if Mark as done worked", "waiting"],
  yours: ["Close the task in your list", "waiting"],
  done: ["Marked as done", "passed"],
  gone: ["Not in your list any more", "idle"],
};

const asksOwner = ["failed", "unknown", "yours"];

export function describeEnd({ state }: Pick<ShownTaskEnd, "state">) {
  const [label, tone] = names[state.kind];
  return {
    ...{ label, tone, needsYou: asksOwner.includes(state.kind) },
    detail:
      state.kind === "wanted"
        ? state.note
        : "reason" in state
          ? state.reason
          : state.kind === "yours"
            ? "The work is over, and this list has no command that marks a task as done."
            : undefined,
  };
}

export const endOf = (
  taskId: string | undefined,
  { taskEnds }: Pick<Snapshot, "taskEnds">,
) => taskEnds?.find((e) => e.taskId === taskId);

// Whether the owner can mark a task as done alone. A workflow or a result that goes on says
// when its work is over.
export function mayMark(subject: Subject) {
  const { completion, overview, project, task } = subject;
  return (
    !!project &&
    !!task &&
    !task.completed &&
    !!tasksOf(task.id).commands &&
    !endOf(task.id, overview) &&
    !live(subject) &&
    !(completion && !isOver(completion))
  );
}

export const markNote = "Ducky runs your command for it, once.";

export const queueOfEnds = ({
  taskEnds = [],
}: Pick<Snapshot, "taskEnds">): QueueItem[] =>
  taskEnds.flatMap((end) => {
    const { label, needsYou, tone } = describeEnd(end);
    return needsYou ? [{ entry: endEntry(end), reason: label, tone }] : [];
  });

// What the list says about a task whose work is over.
export function endNote(taskId: string, data: Pick<Snapshot, "taskEnds">) {
  const end = endOf(taskId, data);
  if (!end) return;
  const { label, tone } = describeEnd(end);
  return { text: label, tone, stuck: tone === "failed" };
}

// The state right after a click. The server gives the ID of a new end.
export const withEnd = (data: Snapshot, request: TaskEndRequest): Snapshot =>
  request.type === "mark"
    ? data
    : {
        ...data,
        taskEnds: data.taskEnds?.flatMap((end) =>
          end.id !== request.id
            ? [end]
            : request.type === "closed"
              ? []
              : [{ ...end, state: { kind: "wanted" } }],
        ),
      };
