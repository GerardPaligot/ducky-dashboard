// Which of two states of one pull request or task is the newer one. The server and the
// page use the same rule.
import { type PR } from "./schema/pulls.ts";
import { type Task } from "./schema/tasks.ts";

export type Known<T> = { readAt: number; changedAt?: string } & (
  { value: T } | { ended: true }
);

// What was learned of each item. A newer state takes the place of the one before, and
// past `most` the one that was learned longest ago goes first.
export function remembered<T>(most = Infinity) {
  const known = new Map<string, Known<T>>();
  return {
    get: (key: string) => known.get(key),
    learn(key: string, next: Known<T>) {
      const last = known.get(key);
      if (last && !isNewer(next, last)) return;
      known.delete(key);
      known.set(key, next);
      if (known.size > most) known.delete(known.keys().next().value!);
    },
    clear: () => known.clear(),
  };
}

export const knownPull = (pr: PR): Known<PR> => ({
  value: pr,
  readAt: pr.readAt ?? 0,
  changedAt: pr.updatedAt,
});

export const knownTask = (task: Task): Known<Task> => ({
  value: task,
  readAt: task.readAt ?? 0,
  changedAt: task.changedAt,
});

// Whether `a` takes the place of `b`, which is already there.
export function isNewer<T>(a: Known<T>, b: Known<T>): boolean {
  const changed = (x: Known<T>) =>
    x.changedAt ? Date.parse(x.changedAt) : NaN;
  const [mine, theirs] = [changed(a), changed(b)];
  // One that ended only returns with a change after its end.
  if ("ended" in b && !("ended" in a)) return mine > theirs;
  if ("ended" in a && !("ended" in b)) return !(theirs > mine);
  if (!Number.isNaN(mine) && !Number.isNaN(theirs) && mine !== theirs)
    return mine > theirs;
  return a.readAt > b.readAt;
}

// The winner, with what depends on the list from the state in its place, and what the
// winner did not read from the older one.
function merge<T extends object>(
  winner: T,
  older: T,
  place: T,
  ofList: (keyof T)[],
  whenRead: (keyof T)[],
) {
  const merged = { ...winner };
  for (const key of ofList)
    if (place[key] === undefined) delete merged[key];
    else merged[key] = place[key];
  for (const key of whenRead)
    if (merged[key] === undefined && older[key] !== undefined)
      merged[key] = older[key];
  return merged;
}

function mergePull(winner: PR, older: PR, place: PR) {
  const merged = merge(
    winner,
    older,
    place,
    [
      ...(["mine", "reviewRequestedFromMe", "quietHidden"] as const),
      ...(["taskId", "taskIds", "intoDefault"] as const),
    ],
    ["unresolved", "mergeState", "approved"],
  );
  // As `complete` in `server/storage/pulls.ts` says what the service did not.
  if (merged.conflicts === undefined && older.conflicts !== undefined) {
    merged.conflicts = older.conflicts;
    merged.conflictsUnsure = true;
  }
  return merged;
}

function mergeTask(winner: Task, older: Task, place: Task) {
  const merged = merge(
    winner,
    older,
    place,
    ["linkedOnly", "prsUnchecked", "project", "projects"],
    ["relations", "openSubtasks", "digest"],
  );
  // The list in its place still calls it open, which it is not any more.
  if (winner.completed && !place.completed) merged.linkedOnly = true;
  return merged;
}

// The newest state of a pull request in its place. Undefined when it ended, so that it
// goes out of the list.
export function newerPull(own: PR, known: Known<PR> | undefined) {
  if (!known) return own;
  const mine = knownPull(own);
  if (isNewer(known, mine))
    return "ended" in known ? undefined : mergePull(known.value, own, own);
  return "value" in known ? mergePull(own, known.value, own) : own;
}

export function newerTask(own: Task, known: Known<Task> | undefined): Task {
  if (!known || "ended" in known) return own;
  return isNewer(known, knownTask(own))
    ? mergeTask(known.value, own, own)
    : mergeTask(own, known.value, own);
}

// A state as it is learned, with what it did not read, which the older one has.
export const learnedPull = (
  pr: PR,
  before: Known<PR> | undefined,
): Known<PR> => ({ ...knownPull(pr), value: newerPull(pr, before) ?? pr });

export const learnedTask = (
  task: Task,
  before: Known<Task> | undefined,
): Known<Task> => ({ ...knownTask(task), value: newerTask(task, before) });
