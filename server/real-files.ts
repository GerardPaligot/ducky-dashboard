import { join } from "node:path";
import { isAway } from "./computers/away.ts";
import {
  codeOf,
  type Disk,
  infoOf,
  isMissing,
  notFile,
} from "./computers/disk.ts";

// Reads what an agent wrote in its worktree, so nothing about it is sure. It can be a link
// to any other file of its computer, or a pipe.

export type Wrong =
  "folder-link" | "link" | "missing" | "not-file" | "large" | "unreadable";

export type RealFile = {
  bytes: Buffer;
  // When it was written.
  at: number;
};

// `path` is in this folder at the top of the worktree.
export async function readReal(
  disk: Disk,
  worktree: string,
  folder: string,
  path: string,
  limit: number,
): Promise<RealFile | { wrong: Wrong }> {
  try {
    const parent = await infoOf(disk, join(worktree, folder));
    if (parent.kind === "link") return { wrong: "folder-link" };
    // One byte more tells that there is more.
    const found = await disk.read(join(worktree, path), { limit: limit + 1 });
    const { bytes, mtimeMs, size } = found;
    return size > limit || bytes.length > limit
      ? { wrong: "large" }
      : { bytes, at: mtimeMs };
  } catch (error) {
    if (isAway(error)) throw error;
    if (isMissing(error)) return { wrong: "missing" };
    const code = codeOf(error);
    if (code === notFile) return { wrong: "not-file" };
    return { wrong: code === "ELOOP" ? "link" : "unreadable" };
  }
}
