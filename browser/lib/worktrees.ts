import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  worktreeList,
  worktreeRemoved,
  worktreeSizes,
  type Worktree,
  type WorktreeList,
  type WorktreeReason,
  type WorktreeRemoval,
} from "../../shared/schema/worktrees.ts";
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

// The list takes a while, so a panel accepts one that was just read.
export const useWorktreeList = (enabled: boolean, staleTime = 0) =>
  useQuery({
    queryKey,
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

// Lives with the app, so a removal continues when the owner opens another page.
export function useWorktrees(shown: boolean, report: (text: string) => void) {
  const client = useQueryClient();
  const [ticked, setTicked] = useState<string[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const live = useWorktreeList(shown);
  const list = live.data;
  const removal = useMutation({
    mutationKey: queryKey,
    networkMode: "always",
    mutationFn: async (worktrees: Worktree[]) => {
      const done: Result[] = worktrees.map((worktree) => ({
        worktree,
        state: "waiting",
      }));
      const tell = (i: number, result: Omit<Result, "worktree">) => {
        done[i] = { ...done[i], ...result };
        setResults([...done]);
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
    onSuccess: (done) => {
      const removed = done.filter((r) => r.state === "removed").length;
      report(`${removed} of ${plural(done.length, "worktree")} removed`);
      client.invalidateQueries({ queryKey });
    },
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
    results,
    dismiss: () => setResults([]),
    removing: removal.isPending,
    remove: (worktrees: Worktree[]) => {
      if (client.isMutating({ mutationKey: queryKey })) return;
      setTicked([]);
      removal.mutate(worktrees);
    },
  };
}
