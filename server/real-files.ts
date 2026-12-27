import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

// Reads what an agent wrote in its worktree, so nothing about it is sure. It can be a link
// to any other file of this Mac, or a pipe.

export type Wrong =
  "folder-link" | "link" | "missing" | "not-file" | "large" | "unreadable";

export type RealFile = {
  bytes: Buffer;
  // When it was written.
  at: number;
};

export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

async function readAll(file: FileHandle, limit: number) {
  // One byte more tells that there is more.
  const buffer = Buffer.alloc(limit + 1);
  let size = 0;
  while (size < buffer.length) {
    const { bytesRead } = await file.read(buffer, size, buffer.length - size);
    if (!bytesRead) break;
    size += bytesRead;
  }
  return buffer.subarray(0, size);
}

// `path` is in this folder at the top of the worktree.
export async function readReal(
  worktree: string,
  folder: string,
  path: string,
  limit: number,
): Promise<RealFile | { wrong: Wrong }> {
  let file: FileHandle | undefined;
  try {
    const parent = await lstat(join(worktree, folder));
    if (parent.isSymbolicLink()) return { wrong: "folder-link" };
    file = await open(
      join(worktree, path),
      // A pipe would wait for its other end.
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = await file.stat();
    if (!stat.isFile()) return { wrong: "not-file" };
    if (stat.size > limit) return { wrong: "large" };
    const bytes = await readAll(file, limit);
    return bytes.length > limit
      ? { wrong: "large" }
      : { bytes, at: stat.mtimeMs };
  } catch (error) {
    const code = codeOf(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { wrong: "missing" };
    return { wrong: code === "ELOOP" ? "link" : "unreadable" };
  } finally {
    await file?.close();
  }
}
