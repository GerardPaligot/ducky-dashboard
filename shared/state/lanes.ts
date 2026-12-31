import { activityLabels } from "../attention.ts";
import { describeCompletion, isOver } from "../completions.ts";
import { isOpen } from "../designs.ts";
import { assignedTaskIds } from "../links.ts";
import { progressLabel, progressOf, progressTone } from "../progress.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { handlesConflicts } from "../workflows-conflicts.ts";
import { finalAnswer } from "../workflows-runs.ts";
import { reviewLabel } from "./labels.ts";
import {
  agentEntry,
  isApproved,
  key,
  prEntry,
  resultEntry,
  taskEntry,
  taskNote,
  type QueueItem,
} from "./work.ts";

// The columns of the board, beside what needs the owner.
export function lanesOf({
  attention,
  busy,
  clicked,
  data,
}: {
  data: Snapshot;
  attention: QueueItem[];
  // What the owner already acted on.
  clicked: QueueItem[];
  busy: Set<string>;
}) {
  const waiting: QueueItem[] = [];
  const ready: QueueItem[] = [];
  const needsAction = new Set(
    [...attention, ...clicked].map((item) => key(item.entry)),
  );
  // The card of a final check already offers to merge its pull request.
  const checked = new Set(
    attention.map(({ entry }) =>
      entry.kind === "Workflow" && finalAnswer(entry.value)
        ? entry.value.pull?.url.toLowerCase()
        : undefined,
    ),
  );
  for (const pr of data.prs) {
    const entry = prEntry(pr);
    if (needsAction.has(key(entry)) || checked.has(pr.url.toLowerCase()))
      continue;
    if (isApproved(pr)) {
      ready.push({
        entry,
        tone: "passed",
        reason: pr.ci ? "Approved · CI passed" : "Approved",
      });
    } else {
      waiting.push({
        entry,
        tone: "pending",
        reason: pr.draft
          ? "Draft"
          : pr.conflicts
            ? handlesConflicts(pr, data)
              ? "Fixing conflicts"
              : activityLabels["pr-conflicts"]
            : pr.ci === "pending"
              ? "CI running"
              : reviewLabel[pr.review],
      });
    }
  }
  const running: QueueItem[] = [
    ...clicked,
    ...data.agents
      .filter((agent) => progressOf(agent).kind === "working")
      .map((agent) => ({
        entry: agentEntry(agent),
        tone: progressTone(agent),
        reason: progressLabel(agent),
      }))
      .filter(({ entry }) => !clicked.some((c) => key(c.entry) === key(entry))),
  ];
  // Its agent is there while it works again.
  for (const result of data.completions ?? []) {
    const { label, needsYou, tone } = describeCompletion(result);
    if (needsYou || isOver(result) || label === "Working") continue;
    (label === "Kept open" ? waiting : running).push({
      ...{ entry: resultEntry(result), tone, reason: label },
    });
  }
  const assigned = new Set(
    data.agents.flatMap((agent) => assignedTaskIds(agent, data)),
  );
  for (const assignment of data.assignments ?? [])
    if (assignment.taskId && assignment.status !== "failed")
      assigned.add(assignment.taskId);
  for (const design of (data.designs ?? []).filter(isOpen))
    assigned.add(design.taskId);
  const tasks = data.tasks.flatMap((task): QueueItem[] => {
    const entry = taskEntry(task);
    const note = taskNote(task, data, busy);
    if (
      task.completed ||
      task.linkedOnly ||
      needsAction.has(key(entry)) ||
      // Conflicts matter even when an agent has the task.
      (assigned.has(task.id) && !note?.stuck)
    )
      return [];
    const { tone, text } = note ?? { tone: "idle", text: "Open task" };
    return [{ entry, tone, reason: text }];
  });
  return { running, waiting, ready, tasks };
}
