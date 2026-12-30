// What the overview left out, read for what the owner opened.
import { useQuery } from "@tanstack/react-query";
import { history, type History } from "../../shared/schema/history.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { read } from "./connection.ts";

export const readHistory = (of: string, signal?: AbortSignal) =>
  read("/api/history?of=" + encodeURIComponent(of), history, { signal });

// It is read again after each refresh of Ducky, which `startedAt` names.
export const useHistory = (of?: string, startedAt?: number) =>
  useQuery<History>({
    queryKey: ["history", of, startedAt],
    enabled: !!of,
    retry: false,
    // The answer before this one stays meanwhile, only for the same thing.
    placeholderData: (before, query) =>
      query?.queryKey[1] === of ? before : undefined,
    queryFn: ({ signal }) => readHistory(of!, signal),
  });

// The list with those of the history that it lacks, and `replace` for the others.
function added<T>(
  list: T[],
  more: T[],
  key: (item: T) => string,
  replace: (item: T, whole: T) => T,
) {
  const whole = new Map(more.map((item) => [key(item), item]));
  const known = new Set(list.map(key));
  return [
    ...list.map((item) => {
      const found = whole.get(key(item));
      return found ? replace(item, found) : item;
    }),
    ...more.filter((item) => !known.has(key(item))),
  ];
}

export function withHistory(data: Snapshot, found?: History): Snapshot {
  if (!found) return data;
  return {
    ...data,
    workflows: {
      ...(data.workflows ?? { saved: [] }),
      runs: added(
        data.workflows?.runs ?? [],
        found.runs,
        (run) => run.id,
        // A dismissed one is short in the overview. Another one only lacks reports.
        (run, whole) =>
          run.dismissed ? whole : { ...run, reports: whole.reports },
      ),
    },
    designs: added(
      data.designs ?? [],
      found.designs,
      (design) => design.id,
      (design) => design,
    ),
    assignments: added(
      data.assignments ?? [],
      found.assignments,
      (launch) => launch.requestId,
      (_, whole) => whole,
    ),
  };
}
