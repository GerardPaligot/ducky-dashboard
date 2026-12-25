import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  worktreeList,
  type Worktree,
  type WorktreeList,
  type WorktreeRemoval,
} from "../../shared/schema/worktrees.ts";
import { save } from "./connection.ts";
import { demoWorktrees, simulateRemoval } from "./demo.ts";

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

function failure(error: unknown): Pick<Result, "state" | "reason"> {
  const status = error instanceof Error ? Number(error.cause) : NaN;
  if (!status)
    return {
      state: "unconfirmed",
      reason: "Ducky did not answer. Refresh to see if it is still there.",
    };
  return {
    state: status < 500 ? "kept" : "unconfirmed",
    reason: (error as Error).message,
  };
}

// Lives with the app, so a removal continues when the owner opens another page.
export function useWorktrees(
  demo: boolean,
  shown: boolean,
  data: Snapshot,
  notify: (text: string) => void,
) {
  const client = useQueryClient();
  const [example, setExample] = useState(demoWorktrees);
  const [ticked, setTicked] = useState<string[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const live = useQuery<WorktreeList>({
    queryKey,
    enabled: !demo && shown,
    retry: false,
    networkMode: "always",
    refetchInterval: 5 * 60000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/worktrees", { signal });
      if (!response.ok) throw new Error();
      return worktreeList.parse(await response.json());
    },
  });
  const list: WorktreeList | undefined = demo
    ? {
        worktrees: example.filter((w) =>
          data.sources?.some((p) => p.enabled && p.name === w.project),
        ),
        errors: [],
      }
    : live.data;
  const removal = useMutation({
    mutationKey: queryKey,
    networkMode: "always",
    mutationFn: async (worktrees: Worktree[]) => {
      const done: Result[] = worktrees.map((worktree) => ({
        worktree,
        state: "waiting",
      }));
      const report = (i: number, result: Pick<Result, "state" | "reason">) => {
        done[i] = { ...done[i], ...result };
        setResults([...done]);
      };
      for (const [i, { id, head, group }] of worktrees.entries()) {
        report(i, { state: "removing" });
        try {
          const wanted: WorktreeRemoval = {
            id,
            head,
            missing: group === "missing",
          };
          if (demo) await simulateRemoval(id, setExample);
          else await save("/api/worktrees/remove", data.csrf, wanted);
          report(i, { state: "removed" });
        } catch (error) {
          report(i, failure(error));
        }
      }
      return done;
    },
    onSuccess: (done) => {
      const removed = done.filter((r) => r.state === "removed").length;
      notify(
        (demo ? "Demo · " : "") +
          `${removed} of ${plural(done.length, "worktree")} removed`,
      );
      if (!demo) client.invalidateQueries({ queryKey });
    },
  });
  return {
    list,
    failed: live.isError && !demo,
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
