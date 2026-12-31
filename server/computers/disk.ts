import { constants, type BigIntStats } from "node:fs";
import {
  appendFile,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { type Row } from "./link.ts";

// The only way to the files of a project. Every path can be a place on another computer. A
// failure has the code of Node, such as ENOENT. A computer that does not answer throws
// `ComputerAway`, so "not there" is always an answer.

export type Kind = "file" | "folder" | "link" | "other";

export interface Info {
  kind: Kind;
  size: number;
  mode: number;
  mtimeMs: number;
  // In nanoseconds.
  mtime: bigint;
  ctime: bigint;
}

export interface Part {
  bytes: Buffer;
  // Of the whole file, when it was opened.
  size: number;
  mtimeMs: number;
}

export interface Entry {
  // Its path from the folder that was listed.
  name: string;
  kind: Kind;
}

export interface Disk {
  // Each answer is what is there, or why it cannot be read.
  infos(
    places: string[],
    how?: { follow?: boolean },
  ): Promise<(Info | { code: string })[]>;
  // Only a real file, never through a link at its end. A pipe does not make it wait.
  read(place: string, how?: { start?: number; limit?: number }): Promise<Part>;
  // One SELECT on a SQLite file that another program can write. It leaves no file beside it.
  // EBUSY means that a later try can work, and ESQLITE that the file has another form.
  rows(place: string, sql: string, values?: SQLInputValue[]): Promise<Row[]>;
  list(place: string, how?: { recursive?: boolean }): Promise<Entry[]>;
  real(place: string): Promise<string>;
  // Fails when something is there.
  write(place: string, content: string, mode?: number): Promise<void>;
  append(place: string, content: string): Promise<void>;
  // With the folders that lead to it.
  makeFolder(place: string, mode?: number): Promise<void>;
  // A new private folder for temporary files, on the computer of `near`.
  makeTemp(near: string, start: string): Promise<string>;
  // `wholeSecond` gives the copy the date of the file, without the part of a second.
  copy(
    from: string,
    to: string,
    how?: { wholeSecond?: boolean },
  ): Promise<void>;
  // With all that is in it. What is not there is no failure.
  remove(place: string): Promise<void>;
}

export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

// Nothing is there. Any other error means that nobody can tell.
export const isMissing = (error: unknown) =>
  ["ENOENT", "ENOTDIR"].includes(codeOf(error) ?? "");

export const failure = (code: string) =>
  Object.assign(Error("A file could not be read: " + code), { code });

// The code of `read` for a folder, a pipe or anything else that is no file.
export const notFile = "ENOTFILE";

export async function infoOf(
  disk: Disk,
  place: string,
  how?: { follow?: boolean },
): Promise<Info> {
  const [found] = await disk.infos([place], how);
  if ("code" in found) throw failure(found.code);
  return found;
}

// Whether something is there now. A link that leads nowhere does not count.
export async function exists(disk: Disk, place: string) {
  const [found] = await disk.infos([place], { follow: true });
  return !("code" in found);
}

// Any other error means that Ducky cannot tell, so it throws. A link counts as something.
export async function isGone(disk: Disk, place: string) {
  const [found] = await disk.infos([place]);
  if (!("code" in found)) return false;
  if (isMissing(found)) return true;
  throw failure(found.code);
}

// The text of a file that can also be a link. Few are one, so only that one costs a question
// more.
export async function readText(
  disk: Disk,
  place: string,
  // At most so many bytes.
  how?: { limit: number },
) {
  const { bytes } = await disk.read(place, how).catch(async (error) => {
    if (codeOf(error) !== "ELOOP") throw error;
    return disk.read(await disk.real(place), how);
  });
  return bytes.toString("utf8");
}

// The same, or undefined when it is not there.
export const textIn = (disk: Disk, place: string, how?: { limit: number }) =>
  readText(disk, place, how).catch((error) => {
    if (isMissing(error)) return;
    throw error;
  });

// What is in a folder. Nothing when it is not there.
export const entriesIn = (disk: Disk, place: string) =>
  disk.list(place).catch((error): Entry[] => {
    if (isMissing(error)) return [];
    throw error;
  });

// The names of the folders in it. A link can lead to one.
export const foldersIn = async (disk: Disk, place: string) =>
  (await entriesIn(disk, place))
    .filter(({ kind }) => kind === "folder" || kind === "link")
    .map(({ name }) => name);

// Whether one of these files is there. Rejects when nobody can tell.
export async function hasOne(disk: Disk, files: string[]) {
  const found = await disk.infos(files, { follow: true });
  if (found.some((info) => !("code" in info))) return true;
  const unread = found.find((info) => !isMissing(info));
  if (unread) throw failure("code" in unread ? unread.code : "");
  return false;
}

const kindOf = (
  of: Record<"isFile" | "isDirectory" | "isSymbolicLink", () => boolean>,
): Kind =>
  of.isFile()
    ? "file"
    : of.isDirectory()
      ? "folder"
      : of.isSymbolicLink()
        ? "link"
        : "other";

// Like Node. One division of the whole number can give a time before the real one.
export const msOf = (ns: bigint) =>
  Number(ns / 1_000_000_000n) * 1000 + Number(ns % 1_000_000_000n) / 1e6;

const infoFrom = (found: BigIntStats): Info => ({
  kind: kindOf(found),
  size: Number(found.size),
  mode: Number(found.mode),
  mtimeMs: msOf(found.mtimeNs),
  mtime: found.mtimeNs,
  ctime: found.ctimeNs,
});

// The size and the time of a SQLite file, of what is not in it yet, and whether the index of
// that part is there. A failure of Node has a path, so only its code stays.
async function databaseAt(path: string) {
  const [file, log, index] = await Promise.all(
    [path, path + "-wal", path + "-shm"].map((name) =>
      stat(name, { bigint: true }).then(
        ({ mtimeNs, size }) => ({ mtimeNs, size }),
        (error) => {
          if (isMissing(error)) return undefined;
          throw failure(codeOf(error) ?? "EIO");
        },
      ),
    ),
  );
  if (!file) throw failure("ENOENT");
  const stamp = [file, log].map((f) => f && `${f.size} ${f.mtimeNs}`).join();
  return { stamp, hasLog: !!log?.size, hasIndex: !!index };
}

async function rowsOf(
  place: string,
  sql: string,
  values: SQLInputValue[] = [],
): Promise<Row[]> {
  if (!/^\s*(SELECT|WITH)\b/i.test(sql)) throw failure("EPERM");
  const path = await realpath(place).catch((error) => {
    throw failure(codeOf(error) ?? "EIO");
  });
  const before = await databaseAt(path);
  // To open it would make the index.
  if (before.hasLog && !before.hasIndex) throw failure("EBUSY");
  const address = pathToFileURL(path);
  // A normal open for reading makes two files, and `immutable` makes none, but it does not
  // see that another program writes. With a log, SQLite would repair a wrong index in its
  // file, except with `readonly_shm`.
  address.search = before.hasLog ? "?readonly_shm=1" : "?immutable=1";
  let rows: Row[] | undefined;
  let code = "ESQLITE";
  try {
    const db = new DatabaseSync(address, { readOnly: true });
    try {
      // Node gives objects without a prototype, and another computer does not.
      const found = db.prepare(sql).all(...values) as Row[];
      rows = found.map((row) => ({ ...row }));
    } finally {
      db.close();
    }
  } catch (error) {
    // Its text can have a path. The last byte is the kind: 5 is busy, 6 is locked,
    // and 8 is an index that it may not repair.
    const { errcode = 0 } = error as { errcode?: number };
    if ([5, 6, 8].includes(errcode & 0xff)) code = "EBUSY";
  }
  if (!rows || !before.hasLog) {
    const after = await databaseAt(path);
    if (after.stamp !== before.stamp) throw failure("EBUSY");
  }
  if (!rows) throw failure(code);
  return rows;
}

export const diskHere: Disk = {
  infos: (places, { follow } = {}) =>
    Promise.all(
      places.map((place) =>
        (follow
          ? stat(place, { bigint: true })
          : lstat(place, { bigint: true })
        ).then(infoFrom, (error) => ({ code: codeOf(error) ?? "EIO" })),
      ),
    ),
  async read(place, { start = 0, limit = Infinity } = {}) {
    const file = await open(
      place,
      // A pipe would wait for its other end.
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const found = await file.stat();
      if (!found.isFile()) throw failure(notFile);
      const { size, mtimeMs } = found;
      const parts: Buffer[] = [];
      let left = limit;
      let at = start;
      // The file can grow while it is read.
      while (left > 0) {
        const expected = Math.max(size - at, 0) + 1;
        const buffer = Buffer.allocUnsafe(Math.min(left, expected, 1 << 24));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, at);
        if (!bytesRead) break;
        parts.push(buffer.subarray(0, bytesRead));
        at += bytesRead;
        left -= bytesRead;
      }
      const bytes = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      return { bytes, size, mtimeMs };
    } finally {
      await file.close();
    }
  },
  rows: rowsOf,
  list: async (place, { recursive = false } = {}) =>
    (await readdir(place, { withFileTypes: true, recursive })).map((entry) => ({
      name: relative(place, join(entry.parentPath, entry.name)),
      kind: kindOf(entry),
    })),
  real: (place) => realpath(place),
  write: (place, content, mode) =>
    writeFile(place, content, { flag: "wx", mode }),
  append: (place, content) => appendFile(place, content),
  makeFolder: async (place, mode) =>
    void (await mkdir(place, { recursive: true, mode })),
  makeTemp: (_near, start) => mkdtemp(join(tmpdir(), start)),
  async copy(from, to, { wholeSecond } = {}) {
    const { mtimeMs } = await stat(from);
    await copyFile(from, to);
    const second = Math.floor(mtimeMs / 1000);
    if (wholeSecond) await utimes(to, second, second);
  },
  remove: (place) => rm(place, { recursive: true, force: true, maxRetries: 3 }),
};
