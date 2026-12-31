import {
  isRemoving,
  type WorktreeRemoval,
  type WorktreeRemovals,
  type WorktreeResult,
  type WorktreeRun,
} from "../shared/schema/worktrees.ts";
import { type WorktreeChecks } from "./checks.ts";
import { type Removed } from "./cleanup-remove.ts";
import { type Stores } from "./storage/index.ts";
import { type Updates } from "./updates.ts";

const again = "Ducky kept this worktree. Select it again to remove it.";

const stopped = "Ducky stopped before it started this one. " + again;

const updating = "Ducky had to restart for an update. " + again;

// Resolves what a run did not finish, because nothing continues by itself.
const halt = (run: WorktreeRun, reason: string): WorktreeRun => ({
  ...run,
  results: run.results.map((result): WorktreeResult => {
    if (result.state === "waiting")
      return { ...result, state: "stayed", reason };
    if (result.state !== "removing") return result;
    return {
      ...result,
      state: "unconfirmed",
      reason:
        "Ducky stopped during this removal. Refresh the list to see if the worktree is still there.",
    };
  }),
});

// Removes the worktrees that the owner confirmed, one at a time, also when no page is
// open.
export function createRemover(
  store: Stores["removals"],
  check: Pick<WorktreeChecks, "changed" | "forget" | "sizeOf" | "sourcesOf">,
  remove: (worktree: WorktreeRemoval) => Promise<Removed>,
  // `changed` hears of each removal, because the agents there are gone.
  {
    changed,
    updates,
  }: {
    changed(worktree: WorktreeRemoval): void;
    updates?: Pick<Updates, "hold">;
  },
) {
  let run = store.last();
  const save = (next: WorktreeRun) => {
    store.save(next);
    run = next;
  };
  if (run && isRemoving(run)) save(halt(run, stopped));

  // The projects of the worktrees of the last run, which have to be checked again.
  const touched = new Set<string>();

  async function work({ results, ...rest }: WorktreeRun) {
    touched.clear();
    const set = (index: number, change: Partial<WorktreeResult>) => {
      results = results.with(index, { ...results[index], ...change });
      save({ ...rest, results });
    };
    for (const [index, { worktree }] of results.entries()) {
      // A restart for an update waits for one removal, not for all of them.
      const release = updates ? updates.hold() : () => {};
      if (!release) {
        save(halt({ ...rest, results }, updating));
        break;
      }
      try {
        set(index, { state: "removing" });
        for (const id of check.sourcesOf(worktree.id)) touched.add(id);
        // The size is forgotten with the worktree.
        const freed =
          worktree.group === "missing" ? undefined : check.sizeOf(worktree.id);
        const answer = await remove(worktree);
        const isGone = answer.state === "removed";
        if (isGone) check.forget(worktree.id);
        set(index, isGone ? { ...answer, freed } : answer);
      } finally {
        release();
        changed(worktree);
      }
    }
    check.changed([...touched]);
  }

  return {
    last: () => run ?? null,
    // Undefined while it still removes others.
    start({ worktrees, place }: WorktreeRemovals): WorktreeRun | undefined {
      if (isRemoving(run)) return;
      const next: WorktreeRun = {
        id: crypto.randomUUID(),
        place,
        results: worktrees.map((worktree) => ({ worktree, state: "waiting" })),
      };
      save(next);
      work(next).catch(() => {
        // Ducky could not write its record, or it closed. The next start then says what
        // was left.
        if (run) run = halt(run, stopped);
        check.changed([...touched]);
      });
      return run;
    },
    // False while it still removes.
    dismiss(id: string) {
      if (run?.id !== id) return true;
      if (isRemoving(run)) return false;
      store.forget();
      run = undefined;
      return true;
    },
  };
}
