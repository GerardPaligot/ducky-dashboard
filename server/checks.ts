import {
  type WorktreeCheck,
  type WorktreeList,
} from "../shared/schema/worktrees.ts";
import { type Listing } from "./cleanup.ts";
import { createSizes } from "./sizes.ts";

// A check reads every worktree, so a page that only asks starts one this rarely.
const pause = 30 * 60_000;

export type WorktreeChecks = ReturnType<typeof createWorktreeCheck>;

// Shares each check of the worktrees between everything that asks, and keeps the last
// good list for a page that does not wait.
export function createWorktreeCheck(
  check: () => Promise<Listing>,
  { sizes = createSizes(), now = Date.now } = {},
) {
  let list: WorktreeList | undefined;
  let changes = 0;
  let running: { change: number; value: Promise<WorktreeList> } | undefined;
  // Follows `running`, because something changed since that one started.
  let next: Promise<WorktreeList> | undefined;
  let startedAt = -Infinity;
  // The ones that were removed while `running` reads. It may still list them.
  const removed = new Set<string>();
  let closed = false;

  function keep(found: WorktreeList) {
    list = found;
    sizes.follow(
      found.worktrees.filter((w) => w.group === "safe").map((w) => w.id),
    );
  }
  const without = (found: WorktreeList): WorktreeList => ({
    ...found,
    worktrees: found.worktrees.filter((w) => !removed.has(w.id)),
  });

  async function run() {
    if (closed) throw Error("Ducky stopped.");
    startedAt = now();
    removed.clear();
    const found = await check();
    const answer = without(found.list);
    if (!closed && !found.silent) keep(answer);
    return answer;
  }
  function start() {
    next = undefined;
    const value = run().finally(() => (running = undefined));
    running = { change: changes, value };
    return value;
  }
  // One that started after the last change.
  function read() {
    if (next) return next;
    if (!running) return start();
    if (running.change === changes) return running.value;
    return (next = running.value.then(start, start));
  }
  // The page then sees the last good list, without an error.
  const readLater = () => void read().catch(() => {});

  return {
    read,
    // What Ducky knows now.
    known(): WorktreeCheck {
      if (now() - startedAt >= pause) readLater();
      return { list, checking: !!(running ?? next), sizes: sizes.read() };
    },
    // What was read before is not true any more.
    changed() {
      changes++;
      readLater();
    },
    forget(id: string) {
      removed.add(id);
      if (list) keep(without(list));
    },
    sizes: sizes.read,
    sizeOf: sizes.of,
    close() {
      closed = true;
      sizes.follow([]);
    },
  };
}
