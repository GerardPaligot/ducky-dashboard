// The snapshot of the tasks at work with what Ducky knows of the other projects. The page
// and the service both build it here.
import { type Known } from "../schema/known.ts";
import { type Snapshot } from "../schema/snapshot.ts";

type Extra = {
  counts?: Known["counts"];
  // When the list of each project was read, by project.
  listedAt?: Record<string, string>;
};

// The numbers and times that `withKnown` put on a snapshot.
export const extraOf = (data: Snapshot) => data as Snapshot & Extra;

export const added = <T>(own: T[], other: T[], keyOf: (item: T) => string) => {
  const has = new Set(own.map(keyOf));
  return [...own, ...other.filter((item) => !has.has(keyOf(item)))];
};

// The overview wins, because it was read for the tasks at work.
export function withKnown(data: Snapshot, found?: Known): Snapshot {
  if (!found) return data;
  const read = new Map(data.projects?.map((p) => [p.id, p]));
  const merged: Snapshot & Extra = {
    ...data,
    projects: added(
      found.projects.map((p) => read.get(p.id) ?? p),
      data.projects ?? [],
      (p) => p.id,
    ),
    sources: added(data.sources ?? [], found.sources, (s) => s.id),
    unavailable: data.unavailable ?? found.unavailable,
    tasks: added(
      data.tasks,
      found.lists.flatMap((list) => list.tasks),
      (t) => t.id,
    ),
    health: added(data.health ?? [], found.health, (h) =>
      h.repository.toLowerCase(),
    ),
    counts: found.counts,
    listedAt: Object.fromEntries(
      found.lists.map((list) => [list.projectId, list.readAt]),
    ),
  };
  return merged;
}
