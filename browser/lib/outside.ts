import { stateOf } from "../../shared/outside.ts";
import { type OutsideText } from "../../shared/schema/outside.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { taskEntry, urgentRuns, type QueueItem } from "./work.ts";

export const outsideStates = {
  unread: "Not confirmed",
  confirmed: "Confirmed",
  changed: "Its text changed",
};

// Where a task from outside is. Undefined for any other task. Only the overview has what the
// owner confirmed.
export const outsideOf = (task: Task, overview: Snapshot) =>
  stateOf(
    task,
    overview.outside?.confirmed.find((c) => c.taskId === task.id),
  );

export const confirmLabel = "Confirm its text";

// Whether the next start on this task waits for the owner. Without the overview, nobody can
// say it.
export const waitsForText = (task: Task, overview: Snapshot) =>
  !!overview.outside &&
  ["unread", "changed"].includes(outsideOf(task, overview) ?? "");

// The same for the form. An agent at work goes on with the text that the owner confirmed.
export const waitsInForm = (task: Task, overview: Snapshot, reuse: boolean) => {
  const text = outsideOf(task, overview);
  return text === "unread" || (text === "changed" && !reuse);
};

// Why no new agent starts.
export const waitsBecause = (changed: boolean) =>
  changed
    ? "The text of this task changed. No new agent starts on it before you confirm it again."
    : "Somebody who is not in the project wrote this task. No agent starts on it before you read and confirm its text.";

// The tasks whose start waits for the owner. A workflow that waits has its own item.
export const outsideNeeds = (data: Snapshot): QueueItem[] =>
  (data.outside?.asked ?? []).flatMap(({ taskId }) => {
    const task = data.tasks.find((t) => t.id === taskId);
    const said = urgentRuns(data).some((run) => run.taskId === taskId);
    return task && !said
      ? [
          {
            ...{ entry: taskEntry(task), tone: "waiting" },
            reason: confirmLabel,
          },
        ]
      : [];
  });

type Change = { kind: "same" | "added" | "removed"; line: string };

// More than this takes too long in a page. Then everything between the same lines changed.
const most = 4_000_000;

const linesOf = ({ body, title }: Pick<OutsideText, "body" | "title">) => [
  title,
  "",
  ...body.split("\n"),
];

// What changed between two texts, by lines.
export function changesOf(
  before: Pick<OutsideText, "body" | "title">,
  after: Pick<OutsideText, "body" | "title">,
): Change[] {
  const [old, now] = [linesOf(before), linesOf(after)];
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start])
    start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < now.length - start &&
    old.at(-1 - end) === now.at(-1 - end)
  )
    end++;
  const as = (kind: Change["kind"], lines: string[]) =>
    lines.map((line): Change => ({ kind, line }));
  const a = old.slice(start, old.length - end);
  const b = now.slice(start, now.length - end);
  return [
    ...as("same", now.slice(0, start)),
    ...(a.length * b.length > most
      ? [...as("removed", a), ...as("added", b)]
      : between(a, b)),
    ...as("same", end ? now.slice(-end) : []),
  ];
}

function between(a: string[], b: string[]): Change[] {
  // How many lines the rest of both has in common.
  const common = Array.from(
    { length: a.length + 1 },
    () => new Uint32Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i][j] =
        a[i] === b[j]
          ? common[i + 1][j + 1] + 1
          : Math.max(common[i + 1][j], common[i][j + 1]);
  const changes: Change[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length)
    if (i < a.length && j < b.length && a[i] === b[j]) {
      changes.push({ kind: "same", line: a[i++] });
      j++;
    } else if (
      i < a.length &&
      (j === b.length || common[i + 1][j] >= common[i][j + 1])
    )
      changes.push({ kind: "removed", line: a[i++] });
    else changes.push({ kind: "added", line: b[j++] });
  return changes;
}
