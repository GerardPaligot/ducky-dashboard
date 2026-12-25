import { type WorktreeSizes } from "../shared/schema/worktrees.ts";
import { execute } from "./orchestrators/index.ts";

// In bytes. It fails when a folder cannot be read, because the rest is not the size.
async function measureFolder(path: string) {
  const { stdout } = await execute("du", ["-sk", path], { timeout: 600_000 });
  return Number.parseInt(stdout, 10) * 1024;
}

// Measures folders in the background, one at a time, because it reads every file.
export function createSizes(measure = measureFolder) {
  // Null when it could not be measured, and undefined while it waits.
  const sizes = new Map<string, number | null | undefined>();
  let measuring = false;
  async function run() {
    if (measuring) return;
    measuring = true;
    for (;;) {
      const next = [...sizes].find(([, size]) => size === undefined)?.[0];
      if (next === undefined) break;
      const size = await measure(next).catch(() => null);
      // It can have left the list meanwhile.
      if (sizes.has(next)) sizes.set(next, Number.isNaN(size) ? null : size);
    }
    measuring = false;
  }
  return {
    // Measures these folders and forgets the others. A folder that stays keeps its size.
    follow(paths: string[]) {
      for (const path of sizes.keys())
        if (!paths.includes(path)) sizes.delete(path);
      for (const path of paths)
        if (!sizes.has(path)) sizes.set(path, undefined);
      void run();
    },
    of: (path: string) => sizes.get(path) ?? undefined,
    read: (): WorktreeSizes => ({
      sizes: Object.fromEntries(
        [...sizes].flatMap(([path, size]) =>
          size === undefined ? [] : [[path, size]],
        ),
      ),
      measuring,
    }),
  };
}
