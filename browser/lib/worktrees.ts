import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  worktreeList,
  type Worktree,
  type WorktreeRemoval,
} from "../../shared/schema/worktrees.ts";
import { read, Refused, send } from "./connection.ts";

export type Result = {
  worktree: Worktree;
  // Unconfirmed: the server cannot say if the worktree is gone.
  state: "waiting" | "removing" | "removed" | "kept" | "unconfirmed";
  reason?: string;
};

export type Worktrees = ReturnType<typeof useWorktrees>;

const queryKey = ["worktrees"];

export const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

export const worktreeName = (w: Worktree) =>
  w.branch ?? "No branch · " + w.head.slice(0, 7);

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
  const live = useQuery({
    queryKey,
    enabled: shown,
    retry: false,
    networkMode: "always",
    refetchInterval: 5 * 60000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => read("/api/worktrees", worktreeList, { signal }),
  });
  const list = live.data;
  const removal = useMutation({
    mutationKey: queryKey,
    networkMode: "always",
    mutationFn: async (worktrees: Worktree[]) => {
      const done: Result[] = worktrees.map((worktree) => ({
        worktree,
        state: "waiting",
      }));
      const tell = (i: number, result: Pick<Result, "state" | "reason">) => {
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
          await send("/api/worktrees/remove", wanted);
          tell(i, { state: "removed" });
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
