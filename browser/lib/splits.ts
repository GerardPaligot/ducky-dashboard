import {
  type ShownRoadmap,
  type ShownStep,
} from "../../shared/schema/roadmaps.ts";
import { type ShownPart, type ShownSplit } from "../../shared/schema/splits.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  isOpenSplit,
  kept,
  progressOf,
  splitNeeds,
  splitOf,
} from "../../shared/splits.ts";
import { isWritten } from "../../shared/tasks.ts";
import { type Entry, type QueueItem } from "./work.ts";

// What the page says about a big task that becomes a few sub tasks.

// Its key is the item of its notification.
export const splitEntry = (value: ShownSplit): Entry => ({
  kind: "Split",
  value,
});

// A sub task that only Ducky has. Its row is on the screen of its whole task.
export const isPart = ({ id, parentId }: Pick<Task, "id" | "parentId">) =>
  isWritten(id) && !!parentId;

// The last split of a task, also once it is over.
export const lastSplit = (
  taskId: string | undefined,
  { splits = [] }: Pick<Snapshot, "splits">,
) => splitOf(taskId, splits) ?? splits.findLast((s) => s.taskId === taskId);

const names: Record<ShownSplit["state"]["kind"], [string, tone: string]> = {
  research: ["Reading the task", "running"],
  questions: ["Questions about the task", "waiting"],
  splitting: ["Splitting the task", "running"],
  proposed: ["Split to approve", "waiting"],
  failed: ["The split needs you", "waiting"],
  whole: ["Starts as one task", "running"],
  running: ["Sub tasks at work", "running"],
  ending: ["Sub tasks done", "passed"],
  over: ["Split", "idle"],
};

const endings = {
  done: ["Split done", "passed"],
  whole: ["Not split", "idle"],
  stopped: ["Split stopped", "idle"],
} as const;

// The state of the whole split, in the words of its card.
export function splitTitle(split: ShownSplit) {
  const { parts, state, whyWhole } = split;
  const needs = splitNeeds(split);
  const [title, tone] =
    state.kind === "over"
      ? endings[state.how]
      : state.kind === "proposed" && whyWhole && !parts.length
        ? (["One task is enough", "waiting"] as const)
        : names[state.kind];
  return { title, tone: needs.length ? "waiting" : tone };
}

// Why it needs the owner, unless a workflow or a result already says it.
export function splitNeed(split: ShownSplit) {
  const needs = splitNeeds(split).filter((n) => !n.told);
  if (!needs.length) return;
  const [{ label, reason }] = needs;
  return {
    reason: label,
    detail:
      needs.length > 1
        ? `${needs.length} things need you.`
        : (reason ?? detailOf(split)),
  };
}

const detailOf = ({ found, parts, state, whyWhole }: ShownSplit) =>
  state.kind === "questions"
    ? found?.questions[0]?.question
    : state.kind === "proposed"
      ? parts.length
        ? new Intl.ListFormat("en").format(parts.map((p) => p.title))
        : whyWhole
      : undefined;

export const queueOfSplits = ({
  splits = [],
}: Pick<Snapshot, "splits">): QueueItem[] =>
  splits.flatMap((split) => {
    const need = splitNeed(split);
    return need
      ? [{ entry: splitEntry(split), tone: "waiting", reason: need.reason }]
      : [];
  });

// What the list says about a whole task. Undefined when its own state is enough.
export function splitNote(taskId: string, { splits }: Snapshot) {
  const split = splitOf(taskId, splits);
  // The result of the task says the rest.
  if (!split || split.state.kind === "ending") return;
  const [need] = splitNeeds(split);
  const { title, tone } = splitTitle(split);
  const done = split.state.kind === "running" && progressOf(split);
  return {
    text: [need?.label ?? (done ? "" : title), done]
      .filter(Boolean)
      .join(" · "),
    tone,
    stuck: false,
  };
}

const stepOf = (part: ShownPart): ShownStep => ({
  ...part,
  botId: part.botId ?? "",
  ...{ reason: part.goal, direction: "", url: "", changes: [] },
});

// The same as a plan, so that a sub task has the row and the words of a step.
export function asPlan(split: ShownSplit): ShownRoadmap {
  const { createdAt, id, parts, projectId, state, version } = split;
  const { at } = state;
  return {
    ...{ id, projectId, createdAt, version: String(version) },
    steps: parts.map(stepOf),
    state:
      state.kind === "running"
        ? { kind: "running", at }
        : !isOpenSplit(split) && state.kind === "over" && state.how !== "done"
          ? { kind: "stopped", at }
          : state.kind === "proposed"
            ? { kind: "proposed" }
            : { kind: "done", at },
  };
}

// The number of a sub task among those that somebody does.
export const numberIn = (split: Pick<ShownSplit, "parts">, key: string) =>
  kept(split.parts).findIndex((p) => p.key === key) + 1;

export const partNames = (split: Pick<ShownSplit, "parts">) => (key: string) =>
  `sub task ${numberIn(split, key)}`;

// The neighbour that a part changes places with, or is joined with.
export function neighbourOf(
  { parts }: Pick<ShownSplit, "parts">,
  key: string,
  by: 1 | -1,
) {
  const list = kept(parts);
  const at = list.findIndex((p) => p.key === key);
  return at < 0 ? undefined : list[at + by];
}

// Before the start of its agent, as on the server.
export const isFree = (
  { launchId, state }: Pick<ShownPart, "launchId" | "state">,
  { assignments }: Pick<Snapshot, "assignments">,
) =>
  (state.kind === "waiting" || state.kind === "stopped") &&
  !assignments?.some((a) => a.requestId === launchId);
