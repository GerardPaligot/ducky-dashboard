import {
  useIsFetching,
  useMutation,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useState } from "react";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  worktreeList,
  worktreeRemoved,
  worktreeSizes,
  type Worktree,
  type WorktreeList,
  type WorktreeReason,
  type WorktreeRemoval,
} from "../../shared/schema/worktrees.ts";
import { client } from "./client.ts";
import { read, Refused, send } from "./connection.ts";

export type Result = {
  worktree: Worktree;
  // Unconfirmed: the server cannot say if the worktree is gone.
  state: "waiting" | "removing" | "removed" | "kept" | "unconfirmed";
  reason?: string;
  // In bytes, when Ducky measured it.
  freed?: number;
};

export type Worktrees = ReturnType<typeof useWorktrees>;

// The list of every project. The one of a project adds the ID of its checkout.
const queryKey = ["worktrees"];

export const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

export const worktreeName = (w: Worktree) =>
  w.branch ?? "No branch · " + w.head.slice(0, 7);

export const reasons: Record<WorktreeReason, string> = {
  "task-complete": "Task complete",
  "pr-merged": "Pull request merged",
  "pr-closed": "Pull request closed",
  inactive: "No activity for seven days",
};

// As the Finder counts.
export function sizeText(bytes: number) {
  const [unit, divisor] =
    bytes >= 1e9 ? ["GB", 1e9] : bytes >= 1e6 ? ["MB", 1e6] : ["KB", 1e3];
  const size = bytes / divisor;
  return `${size < 10 ? Number(size.toFixed(1)) : Math.round(size)} ${unit}`;
}

// The space that a removal freed. A missing folder had none.
export function freedText(results: Result[]) {
  const removed = results.filter(
    (r) => r.state === "removed" && r.worktree.group !== "missing",
  );
  const known = removed.flatMap((r) => r.freed ?? []);
  if (!removed.length) return;
  if (!known.length) return "Ducky did not measure the space that it freed.";
  const missed = removed.length - known.length;
  return (
    `About ${sizeText(known.reduce((sum, size) => sum + size, 0))} freed` +
    (missed ? `, without ${plural(missed, "worktree")} not measured.` : ".")
  );
}

// The ones that nobody needs any more, or only those of a task.
export const safeWorktrees = (list?: WorktreeList, taskId?: string) =>
  list?.worktrees.filter(
    (w) =>
      w.group === "safe" &&
      w.removable &&
      (!taskId || w.taskIds?.includes(taskId)),
  ) ?? [];

// With when the page asked, because a check of every project ends long after that.
type Read = WorktreeList & { askedAt: number };

// It goes on when the owner opens another page, and the last result stays.
const check = (
  path: string,
  key: string[],
  enabled: boolean,
  staleTime = 0,
) => ({
  queryKey: key,
  enabled,
  staleTime,
  gcTime: Infinity,
  retry: false,
  networkMode: "always" as const,
  refetchInterval: 5 * 60000,
  refetchOnWindowFocus: false,
  queryFn: async (): Promise<Read> => {
    const askedAt = Date.now();
    return { ...(await read(path, worktreeList)), askedAt };
  },
});

export type Checked = Pick<
  UseQueryResult<WorktreeList>,
  "data" | "error" | "isFetching" | "refetch"
>;

// The list takes a while, so a panel accepts one that was just read.
export const useWorktreeList = (enabled: boolean, staleTime = 0) =>
  useQuery(check("/api/worktrees", queryKey, enabled, staleTime));

// The worktrees of one project, without a check of the others. When it is not enabled,
// it gives the last result.
export function useProjectWorktrees(
  { id, sourceId }: LinkedProject,
  enabled: boolean,
): Checked {
  const path = `/api/projects/${encodeURIComponent(id)}/worktrees`;
  const own = useQuery(check(path, [...queryKey, sourceId], enabled));
  const { data: all } = useWorktreeList(false);
  // The last check of every project can be a later one.
  const rows =
    all && all.askedAt > (own.data?.askedAt ?? 0)
      ? all.worktrees.filter((w) => w.sourceIds.includes(sourceId))
      : [];
  const { data, error, isFetching, refetch } = own;
  return {
    // Without a row, that check could not list this project.
    data: rows.length ? { worktrees: rows, errors: [] } : data,
    ...{ error, isFetching, refetch },
  };
}

// Ducky measures them in the background, so the list does not wait.
export const useSizes = () =>
  useQuery({
    queryKey: ["worktree-sizes"],
    retry: false,
    networkMode: "always",
    queryFn: ({ signal }) =>
      read("/api/worktrees/sizes", worktreeSizes, { signal }),
    refetchInterval: ({ state }) => (state.data?.measuring ? 1500 : false),
  });

const failure = (error: unknown): Pick<Result, "state" | "reason"> =>
  error instanceof Refused
    ? {
        state: error.status < 500 ? "kept" : "unconfirmed",
        reason: error.message,
      }
    : {
        state: "unconfirmed",
        reason: "Ducky did not answer. Refresh to see if it is still there.",
      };

// What the owner selected and removed in one list.
type Place = { ticked: string[]; results: Result[] };

const untouched: Place = { ticked: [], results: [] };

// The name of the page Worktrees among the projects.
const everywhere = "";

type Removal = { worktrees: Worktree[]; projectId?: string };

// Lives with the app, so a removal continues when the owner opens another page. Each
// linked project has its own selection and results, and so does the page Worktrees.
export function useWorktrees(report: (text: string) => void) {
  const [places, setPlaces] = useState<Record<string, Place>>({});
  const change = (id = everywhere, next: (old: Place) => Partial<Place>) =>
    setPlaces((old) => {
      const place = old[id] ?? untouched;
      return { ...old, [id]: { ...place, ...next(place) } };
    });
  const removal = useMutation({
    mutationKey: queryKey,
    networkMode: "always",
    mutationFn: async ({ worktrees, projectId }: Removal) => {
      const done: Result[] = worktrees.map((worktree) => ({
        worktree,
        state: "waiting",
      }));
      const tell = (i: number, result: Omit<Result, "worktree">) => {
        done[i] = { ...done[i], ...result };
        const results = [...done];
        change(projectId, () => ({ results }));
      };
      for (const [i, { id, head, group }] of worktrees.entries()) {
        tell(i, { state: "removing" });
        try {
          const wanted: WorktreeRemoval = {
            id,
            head,
            missing: group === "missing",
          };
          const { freed } = worktreeRemoved.parse(
            await send("/api/worktrees/remove", wanted),
          );
          tell(i, { state: "removed", freed });
        } catch (error) {
          tell(i, failure(error));
        }
      }
      return done;
    },
    onSuccess: async (done) => {
      const removed = done.flatMap(({ state, worktree }) =>
        state === "removed" ? [worktree.id] : [],
      );
      report(`${removed.length} of ${plural(done.length, "worktree")} removed`);
      // A check that began before can still list them.
      await client.cancelQueries({ queryKey });
      client.setQueriesData<Read>(
        { queryKey },
        (list) =>
          list && {
            ...list,
            worktrees: list.worktrees.filter((w) => !removed.includes(w.id)),
          },
      );
      setPlaces((old) =>
        Object.fromEntries(
          Object.entries(old).map(([place, { ticked, results }]) => [
            place,
            { results, ticked: ticked.filter((id) => !removed.includes(id)) },
          ]),
        ),
      );
      void client.invalidateQueries({ queryKey });
    },
  });
  const checks = { queryKey, type: "active" } as const;
  return {
    checking: useIsFetching(checks) > 0,
    // Checks again the list on screen, if there is one.
    refresh: () => client.refetchQueries(checks),
    // What was done in the list of a linked project, or in the page Worktrees.
    at: (projectId?: string) => ({
      ...(places[projectId ?? everywhere] ?? untouched),
      select: (ids: string[], on: boolean) =>
        change(projectId, ({ ticked }) => ({
          ticked: [
            ...ticked.filter((id) => !ids.includes(id)),
            ...(on ? ids : []),
          ],
        })),
      dismiss: () => change(projectId, () => ({ results: [] })),
    }),
    removing: removal.isPending,
    // Where the removal that runs was started. No project means the page Worktrees.
    from: removal.isPending ? removal.variables : undefined,
    remove: (worktrees: Worktree[], projectId?: string) => {
      if (client.isMutating({ mutationKey: queryKey })) return;
      change(projectId, () => ({ ticked: [] }));
      removal.mutate({ worktrees, projectId });
    },
  };
}
