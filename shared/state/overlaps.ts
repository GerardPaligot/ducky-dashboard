import {
  agentPulls,
  isPullOf,
  prAgents,
  pullTaskIds,
  repositoryOf,
} from "../../shared/links.ts";
import { type Overlap, type Side } from "../../shared/schema/overlaps.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { agentEntry, prEntry, taskEntry, type Entry } from "./work.ts";

// An overlap seen from one of its two sides.
export type Seen = Omit<Overlap, "projectId" | "sides"> & {
  mine: Side;
  other: Side;
};

const sameUrl = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Whether a side is the work of an item.
function isWorkOf({ item, taskIds }: Side, entry: Entry, data: Snapshot) {
  switch (entry.kind) {
    case "Task":
      return taskIds.includes(entry.value.id);
    case "PR":
      return sameUrl(item, entry.value.url);
    case "Agent":
      return (
        item === entry.value.id ||
        agentPulls(entry.value, data).some((p) => sameUrl(item, p.url))
      );
    default:
      return false;
  }
}

export const overlapsOf = (entry: Entry, data: Snapshot): Seen[] =>
  (data.overlaps?.list ?? []).flatMap(({ sides: [a, b], ...rest }) =>
    isWorkOf(a, entry, data)
      ? [{ ...rest, mine: a, other: b }]
      : isWorkOf(b, entry, data)
        ? [{ ...rest, mine: b, other: a }]
        : [],
  );

export const inConflict = ({ result }: Pick<Seen, "result">) =>
  result.kind === "compared" && result.files.length > 0;

// Counts each other task once. Work without a task counts as one.
export function overlapLabel(entry: Entry, data: Snapshot) {
  const others = overlapsOf(entry, data)
    .filter(inConflict)
    .flatMap(({ other }) =>
      other.taskIds.length ? other.taskIds : [other.item],
    );
  const count = new Set(others).size;
  return count
    ? `Overlaps ${count} ${count === 1 ? "task" : "tasks"}`
    : undefined;
}

// The projects of a pull request that have tasks that Ducky did not compare.
export function leftOutOf(pr: PR, data: Snapshot) {
  const { projects = [], overlaps } = data;
  const near = projects.filter(
    (p) => p.repository.toLowerCase() === repositoryOf(pr.url),
  );
  const taskIds = pullTaskIds(pr, prAgents(data).get(pr.url) ?? [], data);
  const own = near.filter((p) => isPullOf(p, pr, taskIds, data));
  // The overview can lack the task that links it. To say nothing would look like a
  // promise, so each project of its repository counts.
  return (own.length ? own : near).flatMap(({ id, name }) => {
    const count = overlaps?.leftOut[id];
    return count ? [{ name, count }] : [];
  });
}

// What to open for a side: its tasks, else its pull request, else its agent.
export function itemsOf({ item, taskIds }: Side, data: Snapshot): Entry[] {
  const tasks = data.tasks.filter((t) => taskIds.includes(t.id));
  if (tasks.length) return tasks.map(taskEntry);
  const pr = data.prs.find((p) => sameUrl(p.url, item));
  if (pr) return [prEntry(pr)];
  const agent = data.agents.find((a) => a.id === item);
  return agent ? [agentEntry(agent)] : [];
}
