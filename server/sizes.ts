import {
  type Worktree,
  type WorktreeSizes,
} from "../shared/schema/worktrees.ts";
import { execute } from "./orchestrators/index.ts";

// In bytes. It fails when a folder cannot be read, because the rest is not the size.
async function measureFolder(path: string) {
  const { stdout } = await execute("du", ["-sk", path], { timeout: 600_000 });
  return Number.parseInt(stdout, 10) * 1024;
}

// Measures folders in the background, one at a time, because it reads every file.
export function createSizes(measure = measureFolder) {
  // A size is null when it could not be measured, and undefined while it waits.
  const folders = new Map<
    string,
    { sourceIds: string[]; size: number | null | undefined }
  >();
  let measuring = false;
  async function run() {
    if (measuring) return;
    measuring = true;
    for (;;) {
      const next = [...folders].find(([, f]) => f.size === undefined)?.[0];
      if (next === undefined) break;
      const size = await measure(next).catch(() => null);
      // It can have left the list meanwhile.
      const folder = folders.get(next);
      if (folder) folder.size = Number.isNaN(size) ? null : size;
    }
    measuring = false;
  }
  return {
    // Measures these folders and forgets the others, or only the others of one project.
    // A folder that stays keeps its size.
    follow(list: Pick<Worktree, "id" | "sourceIds">[], sourceId?: string) {
      for (const [path, { sourceIds }] of folders)
        if (
          (!sourceId || sourceIds.includes(sourceId)) &&
          !list.some(({ id }) => id === path)
        )
          folders.delete(path);
      for (const { id, sourceIds } of list)
        folders.set(id, { sourceIds, size: folders.get(id)?.size });
      void run();
    },
    forget: (path: string) => void folders.delete(path),
    of: (path: string) => folders.get(path)?.size ?? undefined,
    read: (): WorktreeSizes => ({
      sizes: Object.fromEntries(
        [...folders].flatMap(([path, { size }]) =>
          size === undefined ? [] : [[path, size]],
        ),
      ),
      measuring,
    }),
  };
}
