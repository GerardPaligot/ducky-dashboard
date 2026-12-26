import {
  useIsFetching,
  useMutation,
  useMutationState,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  isRemoving,
  worktreeCheck,
  worktreeList,
  worktreeRun,
  worktreeSizes,
  type Worktree,
  type WorktreeCheck,
  type WorktreeList,
  type WorktreeReason,
  type WorktreeRemovals,
  type WorktreeResult,
  type WorktreeRun,
} from "../../shared/schema/worktrees.ts";
import { client, holding, isHeld } from "./client.ts";
import { read, Refused, send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { type Page } from "./navigation.ts";
import { type useNotice } from "./notice.ts";

// What a merge can leave, once Ducky knows it.
export interface Offer {
  // The pull request.
  url: string;
  name: string;
  safe: Worktree[];
  // The others of the same pull request.
  kept: Worktree[];
}

export type Worktrees = ReturnType<typeof useWorktrees>;

const queryKey = ["worktrees"];
// The list of every project. The one of a project adds the ID of its checkout.
const listKey = [...queryKey, "list"];
const runKey = [...queryKey, "run"];
const checkKey = [...queryKey, "check"];

export const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

export const worktreeName = (w: Pick<Worktree, "branch" | "head">) =>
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
export function freedText(results: WorktreeResult[]) {
  const removed = results.filter((r) => r.state === "removed" && !r.missing);
  const known = removed.flatMap((r) => r.freed ?? []);
  if (!removed.length) return;
  if (!known.length) return "Ducky did not measure the space that it freed.";
  const missed = removed.length - known.length;
  return (
    `About ${sizeText(known.reduce((sum, size) => sum + size, 0))} freed` +
    (missed ? `, without ${plural(missed, "worktree")} not measured.` : ".")
  );
}

const isSafe = (w: Worktree) => w.group === "safe" && w.removable;

// The ones that nobody needs any more, or only those of a task.
export const safeWorktrees = (list?: WorktreeList, taskId?: string) =>
  list?.worktrees.filter(
    (w) => isSafe(w) && (!taskId || w.taskIds?.includes(taskId)),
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
  useQuery(check("/api/worktrees", listKey, enabled, staleTime));

// The worktrees of one project, without a check of the others. When it is not enabled,
// it gives the last result.
export function useProjectWorktrees(
  { id, sourceId }: LinkedProject,
  enabled: boolean,
): Checked {
  const path = `/api/projects/${encodeURIComponent(id)}/worktrees`;
  const own = useQuery(check(path, [...listKey, sourceId], enabled));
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
    queryKey: [...queryKey, "sizes"],
    retry: false,
    networkMode: "always",
    queryFn: ({ signal }) =>
      read("/api/worktrees/sizes", worktreeSizes, { signal }),
    refetchInterval: ({ state }) => (state.data?.measuring ? 1500 : false),
  });

type Check = WorktreeCheck & {
  // When the page asked for the first answer that had this list. 0 while the first
  // check runs.
  since: number;
};

// What Ducky knows without a wait.
const useCheck = (enabled: boolean) =>
  useQuery<Check>({
    queryKey: checkKey,
    enabled,
    retry: false,
    networkMode: "always",
    refetchInterval: ({ state: { data } }) =>
      data?.checking || data?.sizes.measuring ? 2500 : 60000,
    queryFn: async ({ signal }) => {
      const asked = Date.now();
      const check = await read("/api/worktrees/check", worktreeCheck, {
        signal,
      });
      // The list stays the earlier one until the check ends.
      const since = check.checking
        ? (client.getQueryData<Check>(checkKey)?.since ?? 0)
        : asked;
      return { ...check, since };
    },
  });

type Removal = { list: Worktree[]; projectId?: string };

const unconfirmed =
  "Ducky did not answer, so the removal is not confirmed. Open Worktrees to see if it started.";

// Asks Ducky to remove worktrees, from the dialog that confirms it. `pull` is the pull
// request whose offer it answers. With a project, the result is in its tab.
export function useRemoval({
  pull,
  projectId,
}: {
  pull?: string;
  projectId?: string;
}) {
  const { go, notify, show, worktrees } = useDucky();
  const gone = useGone();
  const asking = useMutation({
    mutationKey: holding("worktrees"),
    networkMode: "always",
    mutationFn: async ({ list, projectId }: Removal) => {
      try {
        return worktreeRun.parse(
          await send(
            "/api/worktrees/remove",
            {
              projectId,
              worktrees: list.map(({ id, head, branch, group }) => ({
                id,
                head,
                branch,
                missing: group === "missing",
              })),
            } satisfies WorktreeRemovals,
            unconfirmed,
          ),
        );
      } catch (error) {
        throw error instanceof Refused ? error : new Error(unconfirmed);
      }
    },
    onSuccess: (run) => worktrees.started(run, pull),
    onError(error) {
      void client.invalidateQueries({ queryKey: runKey });
      if (gone.current) notify(error.message, true);
    },
  });
  return {
    error: asking.error,
    remove(list: Worktree[]) {
      if (isHeld("worktrees")) return;
      asking.mutate(
        { list, projectId },
        {
          onSuccess() {
            // The result is there.
            if (!projectId) return go("Worktrees");
            show();
            document.querySelector("main")?.scrollTo(0, 0);
          },
        },
      );
    },
  };
}

// The name of the page Worktrees among the projects.
const everywhere = "";

// Lives with the app, so every page knows the removal that runs and the offers. Each
// linked project has its own selection and result, and so does the page Worktrees.
export function useWorktrees(
  page: Page,
  { notify, report }: ReturnType<typeof useNotice>,
) {
  const [places, setPlaces] = useState<Record<string, string[]>>({});
  // The merges whose worktrees were not removed yet.
  const [merges, setMerges] = useState<
    (Pick<Offer, "url" | "name"> & { at: number })[]
  >([]);
  // The run that this page saw at work.
  const watched = useRef<string>(undefined);
  const { data: known } = useCheck(page === "Attention" || merges.length > 0);
  const { data: run } = useQuery<WorktreeRun | null>({
    queryKey: runKey,
    retry: false,
    networkMode: "always",
    refetchInterval: ({ state }) => (isRemoving(state.data) ? 1000 : 15000),
    queryFn: ({ signal }) =>
      read("/api/worktrees/run", worktreeRun.nullable(), { signal }),
  });
  useEffect(() => {
    if (!run) return;
    if (isRemoving(run)) {
      watched.current = run.id;
      return;
    }
    if (watched.current !== run.id) return;
    watched.current = undefined;
    const { results } = run;
    const removed = results
      .filter((r) => r.state === "removed")
      .map((r) => r.id);
    report(
      `${removed.length} of ${plural(results.length, "worktree")} removed`,
    );
    void leave(removed);
  }, [run]);
  // Takes the ones that are gone out of every list.
  async function leave(removed: string[]) {
    // A check that began before can still list them.
    await client.cancelQueries({ queryKey: listKey });
    client.setQueriesData<Read>(
      { queryKey: listKey },
      (list) =>
        list && {
          ...list,
          worktrees: list.worktrees.filter((w) => !removed.includes(w.id)),
        },
    );
    setPlaces((old) =>
      Object.fromEntries(
        Object.entries(old).map(([place, ticked]) => [
          place,
          ticked.filter((id) => !removed.includes(id)),
        ]),
      ),
    );
    void client.invalidateQueries({ queryKey });
  }
  const [asking] = useMutationState({
    filters: { mutationKey: holding("worktrees"), status: "pending" },
    select: ({ state }) => state.variables as Removal,
  });
  // Where the removal that runs was started. No project means the page Worktrees.
  const from: { projectId?: string } | undefined =
    run && isRemoving(run) ? run : asking;
  const dismissal = useMutation({
    networkMode: "always",
    mutationFn: (id: string) => send("/api/worktrees/dismiss", { id }),
    onError: (error) =>
      notify(
        error instanceof Refused
          ? error.message
          : "Ducky did not answer. Try again.",
        true,
      ),
    onSettled: () => client.invalidateQueries({ queryKey: runKey }),
  });
  const drop = (url: string) =>
    setMerges((old) => old.filter((m) => m.url !== url));
  const offers = merges.flatMap(({ url, name, at }): Offer[] => {
    // What Ducky knew before the merge says nothing about it.
    if (!known?.list || known.since < at) return [];
    const rows = known.list.worktrees.filter((w) =>
      w.pulls?.includes(url.toLowerCase()),
    );
    const safe = rows.filter(isSafe);
    const kept = rows.filter((w) => !w.removable);
    return safe.length ? [{ url, name, safe, kept }] : [];
  });
  const checks = { queryKey: listKey, type: "active" } as const;
  return {
    checking: useIsFetching(checks) > 0,
    // Checks again the list on screen, if there is one.
    refresh: () => client.refetchQueries(checks),
    // What was done in the list of a linked project, or in the page Worktrees.
    at: (projectId?: string) => ({
      ticked: places[projectId ?? everywhere] ?? [],
      results: run && run.projectId === projectId ? run.results : [],
      select: (ids: string[], on: boolean) =>
        setPlaces(({ [projectId ?? everywhere]: ticked = [], ...others }) => ({
          ...others,
          [projectId ?? everywhere]: [
            ...ticked.filter((id) => !ids.includes(id)),
            ...(on ? ids : []),
          ],
        })),
    }),
    dismiss: () => run && dismissal.mutate(run.id),
    from,
    removing: !!from,
    async started(run: WorktreeRun, pull?: string) {
      setPlaces((old) => ({ ...old, [run.projectId ?? everywhere]: [] }));
      if (pull) drop(pull);
      // An answer from before the removal must not replace this one.
      await client.cancelQueries({ queryKey: runKey });
      client.setQueryData(runKey, run);
    },
    // The last list that Ducky checked by itself.
    check: known,
    // One at a time.
    offer: offers.at(0),
    drop,
    merged(url: string, name: string) {
      setMerges((old) => [
        ...old.filter((m) => m.url !== url),
        { url, name, at: Date.now() },
      ]);
      void client.invalidateQueries({ queryKey: checkKey });
    },
  };
}
