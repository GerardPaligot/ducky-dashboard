import {
  type Worktree,
  type WorktreeSizes,
} from "../shared/schema/worktrees.ts";
import { ComputerAway } from "./computers/away.ts";
import { computerOf, pathOf } from "../shared/places.ts";
import { type Run, runHere } from "./computers/run.ts";

// In bytes. It fails when a folder cannot be read, because the rest is not the size.
export const measureWith =
  (runAt: (computer: string) => Run) => async (place: string) => {
    const computer = computerOf(place);
    const { stdout } = await (computer ? runAt(computer) : runHere)({
      argv: ["du", "-sk", pathOf(place)],
      timeout: 600_000,
    });
    return Number.parseInt(stdout, 10) * 1024;
  };

const noComputer = (computer: string) => {
  throw new ComputerAway(computer);
};

interface Folder {
  sourceIds: string[];
  safe: boolean;
  // A page asked for its size. A safe one does not wait for that.
  asked: boolean;
  // Null when it could not be measured, and undefined while it waits.
  size?: number | null;
}

// Measures folders in the background, one at a time, because it reads every file.
export function createSizes(measure = measureWith(noComputer)) {
  const folders = new Map<string, Folder>();
  let running = false;
  const waiting = () =>
    [...folders].filter(([, f]) => (f.safe || f.asked) && f.size === undefined);
  async function run() {
    if (running) return;
    running = true;
    for (;;) {
      const rows = waiting();
      const next = rows.find(([, f]) => f.safe) ?? rows[0];
      if (!next) break;
      const [path, folder] = next;
      const size = await measure(path).catch(() => null);
      // Nobody reads this folder any more if it left the list or became safe meanwhile.
      folder.size = Number.isNaN(size) ? null : size;
    }
    running = false;
  }
  return {
    // Measures the safe folders and forgets the ones that left, or only those of one
    // project. A folder that stays keeps its size, unless it becomes safe, because its
    // size can be old.
    follow(
      list: Pick<Worktree, "id" | "sourceIds" | "group">[],
      sourceId?: string,
    ) {
      for (const [path, { sourceIds }] of folders)
        if (
          (!sourceId || sourceIds.includes(sourceId)) &&
          !list.some(({ id }) => id === path)
        )
          folders.delete(path);
      for (const { id, sourceIds, group } of list) {
        const safe = group === "safe";
        const known = folders.get(id);
        if (known && (known.safe || !safe))
          Object.assign(known, { sourceIds, safe });
        else folders.set(id, { sourceIds, safe, asked: false });
      }
      void run();
    },
    forget: (path: string) => void folders.delete(path),
    of: (path: string) => folders.get(path)?.size ?? undefined,
    // With `all`, it also measures the folders that are not safe.
    read(all = false): WorktreeSizes {
      if (all) {
        for (const folder of folders.values()) folder.asked = true;
        void run();
      }
      return {
        sizes: Object.fromEntries(
          [...folders].flatMap(([path, { size }]) =>
            size === undefined ? [] : [[path, size]],
          ),
        ),
        measuring: waiting().some(([, folder]) => all || folder.safe),
      };
    },
  };
}
