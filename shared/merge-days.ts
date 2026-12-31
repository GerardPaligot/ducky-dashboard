import { startOf } from "./costs.ts";
import {
  type DayMerge,
  type MergeDay,
  type MergeDays,
  type ProblemReason,
} from "./schema/merge-days.ts";

// A merged task, with the pull requests that Ducky knows of it. One without a time was not
// seen in a list of the code service.
export type MergedWork = {
  taskId: string;
  at: string;
  pulls: { number: number; at?: string }[];
};

// By the number of a pull request, or by task in a project without them.
export type ProblemsOf = Map<number | string, ProblemReason[]>;

// What was read about the problems. "yours" when only the owner can say one.
export type Checked =
  { from: string; to: string; failed: boolean } | "yours" | undefined;

// Two tasks can have the same merge.
const mergeOf = ({ pull, taskId }: DayMerge) => pull ?? taskId;

// The merged tasks. An earlier merge of the same task does not count.
export const countedIn = (merges: DayMerge[]) =>
  merges.filter((m) => m.counted).length;

// The merges with a problem, each one once.
export const problemsIn = (merges: DayMerge[]) =>
  new Set(merges.flatMap((m) => (m.reasons.length ? [mergeOf(m)] : []))).size;

const dateText = (day: Date) =>
  [
    String(day.getFullYear()).padStart(4, "0"),
    ...[day.getMonth() + 1, day.getDate()].map((n) =>
      String(n).padStart(2, "0"),
    ),
  ].join("-");

// The days of this computer that the period touches. One can have 23 or 25 hours.
function placesOf(start: Date, now: Date) {
  const places: { from: number; to: number; date: string }[] = [];
  const dayAt = (i: number) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
  for (let i = 0; dayAt(i) <= now; i++)
    places.push({
      ...{ from: dayAt(i).getTime(), to: dayAt(i + 1).getTime() },
      date: dateText(dayAt(i)),
    });
  return places;
}

// The merged tasks of each day of a period, and the merges that had a problem. A task counts
// by the same rule as in `periodOf`, so both numbers agree.
export function mergeDaysOf({
  merged,
  problems,
  since,
  checked,
  days,
  now,
}: {
  merged: MergedWork[];
  problems: ProblemsOf;
  // Since when Ducky records.
  since: string;
  checked: Checked;
  days: number;
  now: number;
}): MergeDays {
  const start = startOf(days, now);
  const isChecked = (at?: string) =>
    checked === "yours" ||
    (!!checked && !!at && at >= checked.from && at < checked.to);
  let atLeast = checked !== "yours" && (!checked || checked.failed);
  const rows = merged.flatMap(({ at, pulls, taskId }): DayMerge[] => {
    const timed = pulls
      .flatMap((p) => (p.at ? [{ number: p.number, at: p.at }] : []))
      .sort((a, b) => (a.at < b.at ? -1 : 1));
    const untimed = pulls.filter((p) => !p.at).map((p) => p.number);
    const last = timed.pop();
    const pull =
      last?.number ?? (untimed.length ? Math.max(...untimed) : undefined);
    const reasonsOf = (keys: (number | string)[]) =>
      keys.flatMap((key) => problems.get(key) ?? []);
    if (at >= start && !isChecked(last && at)) atLeast = true;
    return [
      {
        ...{ taskId, at, pull, counted: true },
        reasons: reasonsOf([
          taskId,
          ...(last ? [last.number] : []),
          ...untimed,
        ]),
      },
      ...timed
        .map(({ at, number }) => ({
          ...{ taskId, at, pull: number, counted: false },
          reasons: reasonsOf([number]),
        }))
        .filter((m) => m.reasons.length),
    ].filter((m) => m.at >= start);
  });
  const places = placesOf(new Date(start), new Date(now));
  const byPlace = Map.groupBy(rows, ({ at }) => {
    const found = places.findIndex((p) => Date.parse(at) < p.to);
    // The clock of the code service can be a little ahead.
    return found < 0 ? places.length - 1 : found;
  });
  const recordedAt = Date.parse(since);
  return {
    days: places.map(({ date, from, to }, i): MergeDay => {
      const merges = (byPlace.get(i) ?? []).sort(
        (a, b) =>
          Number(!a.reasons.length) - Number(!b.reasons.length) ||
          (a.at > b.at ? -1 : Number(a.at < b.at)),
      );
      // A merge from before the records says nothing about the others of its day.
      const recorded =
        from >= recordedAt
          ? "all"
          : to > recordedAt || merges.length
            ? "part"
            : "none";
      return {
        ...{ date, recorded, merges },
        ...(from < Date.parse(start) && { cut: true }),
      };
    }),
    merged: countedIn(rows),
    problems: problemsIn(rows),
    ...(atLeast && { atLeast: true }),
  };
}
