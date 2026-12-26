import {
  keepPreviousData,
  useIsFetching,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useRef, useState } from "react";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  worktreeList,
  worktreeRemoved,
  worktreeSizes,
  type Worktree,
  type WorktreeKeeping,
  type WorktreeList,
  type WorktreeReason,
  type WorktreeRemoval,
} from "../../shared/schema/worktrees.ts";
import { client } from "./client.ts";
import { read, Refused, remote, send } from "./connection.ts";
import { type useNotice } from "./notice.ts";

export type Result = {
  worktree: Worktree;
  // Unconfirmed: the server cannot say if the worktree is gone.
  state: "waiting" | "removing" | "removed" | "stayed" | "unconfirmed";
  reason?: string;
  // In bytes, when Ducky measured it.
  freed?: number;
};

export type Worktrees = ReturnType<typeof useWorktrees>;

// The list of every project. The one of a project adds the ID of its checkout.
const queryKey = ["worktrees"];

export const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

// In the order of the page.
export const sections = {
  ready: "Ready to clean",
  look: "Needs a look",
  use: "In use",
};

export type SectionName = keyof typeof sections;

export function sectionOf({ group, kept }: Worktree): SectionName {
  if (group === "missing") return "look";
  if (kept) return "use";
  if (group === "safe") return "ready";
  return group === "risk" || group === "unknown" ? "look" : "use";
}

// The mark of the owner protects files, and a missing folder has none.
export const canSelect = ({ removable, kept, group }: Worktree) =>
  removable && (!kept || group === "missing");

// The ones that nobody needs any more, or only those of a task.
export const readyWorktrees = (list?: WorktreeList, taskId?: string) =>
  list?.worktrees.filter(
    (w) =>
      sectionOf(w) === "ready" &&
      canSelect(w) &&
      (!taskId || w.taskIds?.includes(taskId)),
  ) ?? [];

const reasons: Record<WorktreeReason, string> = {
  "task-complete": "Task complete",
  "pr-merged": "Pull request merged",
  "pr-closed": "Pull request closed",
  inactive: "No activity for seven days",
};

// Such as "2 files are".
export const are = (count: number, one: string) =>
  `${plural(count, one)} ${count === 1 ? "is" : "are"}`;

function riskOf({ files = 0, commits = 0 }: Worktree) {
  const lost = [
    files && are(files, "file") + " not committed",
    commits && are(commits, "commit") + " not on GitHub",
  ].filter(Boolean);
  const them = files + commits === 1 ? "it" : "them";
  const save = files ? "Commit and push" : "Push";
  return `${lost.join(" and ")}. ${save} ${them}, or discard ${them} if you do not need ${them}.`;
}

// Why a worktree is in its section, and what the owner can do about it.
export function reasonOf(w: Worktree): string {
  const { group, kept, note, pr, reason = "inactive" } = w;
  if (kept && group !== "missing") return "Kept by you";
  if (note) return note;
  switch (group) {
    case "safe":
      return reasons[reason];
    case "risk":
      return riskOf(w);
    case "missing":
      return `Its folder is gone, but Git still lists it. Select it${remote ? " on your Mac" : ""} to forget it, or run git worktree repair <new path> if you moved it.`;
    case "unknown":
      return "Ducky could not check everything there. Refresh to try again.";
    case "active":
      return "There was activity in the last seven days.";
    case "waiting":
      return pr
        ? `Its pull request #${pr.number} is open.`
        : "Its task is still open.";
    case "kept":
      return "Ducky never removes it.";
  }
}

// As the Finder counts.
export function sizeText(bytes: number) {
  const [unit, divisor] =
    bytes >= 1e9 ? ["GB", 1e9] : bytes >= 1e6 ? ["MB", 1e6] : ["KB", 1e3];
  const size = bytes / divisor;
  return `${size < 10 ? Number(size.toFixed(1)) : Math.round(size)} ${unit}`;
}

// The space that a removal freed. A missing folder had none.
function freedText(results: Result[]) {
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

// What a cleanup did, in one line.
export function resultText(results: Result[]) {
  const count = (state: Result["state"]) =>
    results.filter((r) => r.state === state).length;
  const unknown = count("unconfirmed");
  return [
    `${plural(count("removed"), "worktree")} removed, ${count("stayed")} stayed` +
      (unknown ? `, ${unknown} not confirmed.` : "."),
    freedText(results),
  ]
    .filter(Boolean)
    .join(" ");
}

// With when the page asked, because a check of every project ends long after that.
type Read = WorktreeList & { askedAt: number };

const sizesKey = ["worktree-sizes"];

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
    const list = await read(path, worktreeList);
    // Ducky measures the folders of each new list.
    void client.invalidateQueries({ queryKey: sizesKey });
    return { ...list, askedAt };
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

// Ducky measures them in the background, so the list does not wait. With `all`, it also
// measures the ones that are not safe.
export const useSizes = (all: boolean, enabled: boolean) =>
  useQuery({
    queryKey: [...sizesKey, all],
    enabled,
    retry: false,
    networkMode: "always",
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      read("/api/worktrees/sizes" + (all ? "?all" : ""), worktreeSizes, {
        signal,
      }),
    refetchInterval: ({ state }) => (state.data?.measuring ? 1500 : false),
  });

const failure = (error: unknown): Pick<Result, "state" | "reason"> =>
  error instanceof Refused
    ? {
        state: error.status < 500 ? "stayed" : "unconfirmed",
        reason: error.message,
      }
    : {
        state: "unconfirmed",
        reason: "Ducky did not answer. Refresh to see if it is still there.",
      };

// A list on screen: the one of a project, of a task, or else of the page Worktrees.
export type Place = { projectId?: string; taskId?: string };

const nameOf = ({ projectId, taskId }: Place) =>
  taskId ? "task/" + taskId : (projectId ?? "");

// What was removed in one place, and the IDs of its list at that time.
type Cleanup = { place: Place; order: string[]; results: Result[] };

const isRunning = ({ results }: Cleanup) =>
  results.some((r) => r.state === "waiting" || r.state === "removing");

const changeLists = (next: (rows: Worktree[]) => Worktree[]) =>
  client.setQueriesData<Read>(
    { queryKey },
    (list) => list && { ...list, worktrees: next(list.worktrees) },
  );

// Lives with the app, so a removal continues when the owner opens another page.
export function useWorktrees({
  notify,
  report,
}: Pick<ReturnType<typeof useNotice>, "notify" | "report">) {
  const [cleanups, setCleanups] = useState<Record<string, Cleanup>>({});
  // The worktrees whose mark is being saved.
  const [saving, setSaving] = useState<string[]>([]);
  // The state changes too late for the second click of a double click.
  const busy = useRef(false);

  async function remove(worktrees: Worktree[], place: Place, order: string[]) {
    if (busy.current) return;
    busy.current = true;
    const results = worktrees.map((worktree): Result => ({
      worktree,
      state: "waiting",
    }));
    const tell = (i: number, result: Omit<Result, "worktree">) => {
      results[i] = { ...results[i], ...result };
      setCleanups((old) => ({
        ...old,
        [nameOf(place)]: { place, order, results: [...results] },
      }));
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
    busy.current = false;
    const removed = results.flatMap(({ state, worktree }) =>
      state === "removed" ? [worktree.id] : [],
    );
    report(
      `${removed.length} of ${plural(results.length, "worktree")} removed`,
    );
    // A check that began before can still list them.
    await client.cancelQueries({ queryKey });
    changeLists((rows) => rows.filter((w) => !removed.includes(w.id)));
    void client.invalidateQueries({ queryKey });
  }

  // Says if Ducky saved the mark. `saved` runs just before the lists have it.
  async function keep({ id }: Worktree, kept: boolean, saved: () => void) {
    setSaving((old) => [...old, id]);
    try {
      const wanted: WorktreeKeeping = { id, kept };
      await send("/api/worktrees/keep", wanted);
      // A check that began before can still have the last mark.
      const running = client
        .getQueryCache()
        .findAll({ queryKey, fetchStatus: "fetching" });
      await client.cancelQueries({ queryKey });
      saved();
      changeLists((rows) =>
        rows.map((w) => (w.id === id ? { ...w, kept } : w)),
      );
      void client.refetchQueries({ predicate: (q) => running.includes(q) });
      return true;
    } catch (error) {
      notify(
        error instanceof Refused
          ? error.message
          : "Ducky did not answer. Refresh to see if it is kept.",
        true,
      );
      return false;
    } finally {
      setSaving((old) => old.filter((other) => other !== id));
    }
  }

  const checks = { queryKey, type: "active" } as const;
  // Where the removal that runs was started.
  const from = Object.values(cleanups).find(isRunning)?.place;
  return {
    checking: useIsFetching(checks) > 0,
    // Checks again the list on screen, if there is one.
    refresh: () => client.refetchQueries(checks),
    at(place: Place) {
      const none: Cleanup = { place, order: [], results: [] };
      const cleanup = cleanups[nameOf(place)] ?? none;
      return {
        ...cleanup,
        running: isRunning(cleanup),
        dismiss: () =>
          setCleanups(({ [nameOf(place)]: _, ...others }) => others),
      };
    },
    removing: !!from,
    from,
    remove,
    keep,
    saving,
  };
}
