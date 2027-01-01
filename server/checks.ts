import {
  type Worktree,
  type WorktreeCheck,
  type WorktreeList,
} from "../shared/schema/worktrees.ts";
import { computerOf } from "../shared/places.ts";
import { type Listing } from "./cleanup-list.ts";
import { createSizes } from "./sizes.ts";

// A check runs hundreds of Git commands, which would slow the answer after a merge.
export const afterAnswer = 2000;

const unchecked =
  "Ducky could not check the worktrees yet. Open Worktrees to see why.";

const incomplete =
  "Ducky could not check all its worktrees. Refresh the page later to check again.";

export type WorktreeChecks = ReturnType<typeof createWorktreeCheck>;

// Shares each check of the worktrees between everything that asks, and keeps the last
// good list for a page that does not wait.
export function createWorktreeCheck(
  // Of every project, or only of this one.
  check: (sourceId?: string) => Promise<Listing>,
  { sizes = createSizes(), now = Date.now } = {},
) {
  let list: WorktreeList | undefined;
  let failed = false;
  let changes = 0;
  let running: { change: number; value: Promise<WorktreeList> } | undefined;
  // Follows `running`, because something changed since that one started.
  let next: Promise<WorktreeList> | undefined;
  // When all were checked, and each project that was checked by itself since then.
  let listedAt: number | undefined;
  const readAt = new Map<string, number>();
  // The projects that changed, whose check is put off.
  const due = new Set<string>();
  // One project does not wait for the others, so its check runs beside `running`.
  // `after` a change, which a page does not share: it can ask for what happened since.
  const projects = new Map<
    string,
    { after: boolean; change: number; value: Promise<WorktreeList> }
  >();
  // For each check that runs, the ones that were removed meanwhile. It may still list
  // them.
  const reading = new Set<Set<string>>();
  let closed = false;
  // The start of a check that is put off.
  let putOff: NodeJS.Timeout | undefined;

  const follow = ({ worktrees }: WorktreeList, sourceId?: string) =>
    sizes.follow(
      worktrees.filter((w) => w.group !== "missing"),
      sourceId,
    );
  const without = (
    found: WorktreeList,
    removed: Set<string>,
  ): WorktreeList => ({
    ...found,
    worktrees: found.worktrees.filter((w) => !removed.has(w.id)),
  });

  const whole = ({ list, partial = [] }: Listing): WorktreeList => ({
    ...list,
    errors: [...list.errors, ...partial],
  });

  // Of every project, or of one. A silent one keeps its earlier rows.
  function keep(
    { away = [], list: found, silent }: Listing,
    sourceId?: string,
  ) {
    const isSilent = (w: Worktree) =>
      away.some((computer) => computerOf(w.id) === computer) ||
      w.sourceIds.some((id) => silent.includes(id));
    const isAsked = ({ sourceIds }: { sourceIds?: string[] }) =>
      !sourceId || !sourceIds || sourceIds.includes(sourceId);
    const heard = found.worktrees.filter((w) => !isSilent(w));
    // Nothing is known yet, which is not an empty list.
    failed = !list && !!(silent.length + away.length) && !heard.length;
    if (failed) return;
    const others = list?.worktrees.filter((w) => !isAsked(w)) ?? [];
    const earlier =
      list?.worktrees.filter((w) => isAsked(w) && isSilent(w)) ?? [];
    const known = new Set(earlier.flatMap((w) => w.sourceIds));
    // Without earlier rows, only this says that the project is missing.
    const missing = new Map(
      found.worktrees
        .filter((w) => isSilent(w) && !w.sourceIds.some((id) => known.has(id)))
        .map(({ project, sourceIds }) => [
          sourceIds.join("\n"),
          { project, sourceIds, reason: incomplete },
        ]),
    );
    if (sourceId) readAt.set(sourceId, now());
    else {
      listedAt = now();
      readAt.clear();
    }
    list = {
      worktrees: [...others, ...heard, ...earlier],
      errors: [
        ...(list?.errors.filter((e) => !isAsked(e)) ?? []),
        ...found.errors,
        ...missing.values(),
      ],
    };
  }

  async function ask(sourceId?: string): Promise<Listing> {
    if (closed) throw Error("Ducky stopped.");
    const removed = new Set<string>();
    reading.add(removed);
    try {
      const found = await check(sourceId);
      return { ...found, list: without(found.list, removed) };
    } finally {
      reading.delete(removed);
    }
  }
  async function run() {
    const found = await ask().catch((error: unknown) => {
      failed = true;
      throw error;
    });
    if (!closed) {
      keep(found);
      if (list) follow(list);
    }
    return whole(found);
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
  function readProject(sourceId: string, after = false) {
    const last = projects.get(sourceId);
    if (last?.change === changes && !last.after) return last.value;
    const value = ask(sourceId)
      .then((found) => {
        // A newer one knows better.
        if (!closed && projects.get(sourceId) === mine) {
          keep(found, sourceId);
          if (!found.silent.length) follow(found.list, sourceId);
        }
        return whole(found);
      })
      .catch((error: unknown) => {
        failed = true;
        throw error;
      })
      .finally(() => {
        if (projects.get(sourceId) === mine) projects.delete(sourceId);
      });
    const mine = { after, change: changes, value };
    projects.set(sourceId, mine);
    return value;
  }
  // The page then sees the last good list, without an error.
  function readDue() {
    for (const id of due) void readProject(id, true).catch(() => {});
    due.clear();
  }

  return {
    read,
    readProject,
    // The last list and when each project of it was checked, without a read.
    last: () =>
      list && {
        list,
        at: (sourceId: string) => readAt.get(sourceId) ?? listedAt,
      },
    // What Ducky knows now. It starts no check.
    known(): WorktreeCheck {
      return {
        ...{
          list,
          checking: !!(running ?? next ?? putOff) || projects.size > 0,
          sizes: sizes.read(),
        },
        ...(!list && failed && { problem: unchecked }),
      };
    },
    // What was read of these projects is not true any more. Their check can start a
    // little later.
    changed(sourceIds: string[], later = 0) {
      changes++;
      for (const id of sourceIds) due.add(id);
      clearTimeout(putOff);
      putOff = undefined;
      if (!later || !due.size) return readDue();
      putOff = setTimeout(() => {
        putOff = undefined;
        readDue();
      }, later);
      putOff.unref();
    },
    sourcesOf: (id: string) =>
      list?.worktrees.find((w) => w.id === id)?.sourceIds ?? [],
    forget(id: string) {
      for (const removed of reading) removed.add(id);
      if (list) list = without(list, new Set([id]));
      sizes.forget(id);
    },
    // The owner chose to keep it, or not any more. A check that runs reads that by itself.
    mark(id: string, kept: boolean) {
      if (list)
        list = {
          ...list,
          worktrees: list.worktrees.map((w) =>
            w.id === id ? { ...w, kept } : w,
          ),
        };
    },
    sizes: sizes.read,
    sizeOf: sizes.of,
    close() {
      closed = true;
      clearTimeout(putOff);
      sizes.follow([]);
    },
  };
}
