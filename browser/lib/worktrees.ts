import { useIsMutating, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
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
  type WorktreeRemoval,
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

// The list takes a while, so a panel accepts one that was just read.
export const useWorktreeList = (enabled: boolean, staleTime = 0) =>
  useQuery({
    queryKey: [...queryKey, "list"],
    enabled,
    staleTime,
    retry: false,
    networkMode: "always",
    refetchInterval: 5 * 60000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => read("/api/worktrees", worktreeList, { signal }),
  });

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

const unconfirmed =
  "Ducky did not answer, so the removal is not confirmed. Open Worktrees to see if it started.";

// Asks Ducky to remove worktrees, from the dialog that confirms it. `pull` is the pull
// request whose offer it answers.
export function useRemoval(pull?: string) {
  const { go, notify, worktrees } = useDucky();
  const gone = useGone();
  const asking = useMutation({
    mutationKey: holding("worktrees"),
    networkMode: "always",
    mutationFn: async (list: Worktree[]) => {
      try {
        return worktreeRun.parse(
          await send(
            "/api/worktrees/remove",
            {
              worktrees: list.map(
                ({ id, head, branch, group }): WorktreeRemoval => ({
                  id,
                  head,
                  branch,
                  missing: group === "missing",
                }),
              ),
            },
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
      // The result is there.
      asking.mutate(list, { onSuccess: () => go("Worktrees") });
    },
  };
}

// Lives with the app, so every page knows the removal that runs and the offers.
export function useWorktrees(
  page: Page,
  { notify, report }: ReturnType<typeof useNotice>,
) {
  const [ticked, setTicked] = useState<string[]>([]);
  // The merges whose worktrees were not removed yet.
  const [merges, setMerges] = useState<
    (Pick<Offer, "url" | "name"> & { at: number })[]
  >([]);
  // The run that this page saw at work.
  const watched = useRef<string>(undefined);
  const live = useWorktreeList(page === "Worktrees");
  const list = live.data;
  const { data: check } = useCheck(page === "Attention" || merges.length > 0);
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
    const removed = results.filter((r) => r.state === "removed").length;
    report(`${removed} of ${plural(results.length, "worktree")} removed`);
    void client.invalidateQueries({ queryKey });
  }, [run]);
  const asking = useIsMutating({ mutationKey: holding("worktrees") });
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
    if (!check?.list || check.since < at) return [];
    const rows = check.list.worktrees.filter((w) =>
      w.pulls?.includes(url.toLowerCase()),
    );
    const safe = rows.filter(isSafe);
    const kept = rows.filter((w) => !w.removable);
    return safe.length ? [{ url, name, safe, kept }] : [];
  });
  return {
    list,
    failed: live.isError,
    checking: live.isFetching,
    refresh: () => live.refetch(),
    selected:
      list?.worktrees.filter((w) => w.removable && ticked.includes(w.id)) ?? [],
    select: (ids: string[], on: boolean) =>
      setTicked((old) => [
        ...old.filter((id) => !ids.includes(id)),
        ...(on ? ids : []),
      ]),
    results: run?.results ?? [],
    dismiss: () => run && dismissal.mutate(run.id),
    removing: isRemoving(run) || asking > 0,
    async started(run: WorktreeRun, pull?: string) {
      setTicked([]);
      if (pull) drop(pull);
      // An answer from before the removal must not replace this one.
      await client.cancelQueries({ queryKey: runKey });
      client.setQueryData(runKey, run);
    },
    // The last list that Ducky checked by itself.
    check,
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
