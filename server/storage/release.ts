// What the release script and the server share in ~/.ducky.
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { progress, type Progress } from "../../shared/schema.ts";

export const updateLabel = "local.ducky.update";
export const servicePlist = (label: string) =>
  join(homedir(), "Library", "LaunchAgents", label + ".plist");

// "current" is the live release. "previous" is the one a rollback returns to.
export function linked(folder: string, name: "current" | "previous") {
  try {
    return basename(readlinkSync(join(folder, name)));
  } catch {
    return;
  }
}

export function writeProgress(
  folder: string,
  commit: string,
  step: Progress["step"],
  message?: string,
) {
  const file = join(folder, "update.json");
  const value: Progress = {
    commit,
    step,
    at: new Date().toISOString(),
    message,
  };
  writeFileSync(file + ".new", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".new", file);
}

export function readProgress(folder: string) {
  try {
    return progress.parse(
      JSON.parse(readFileSync(join(folder, "update.json"), "utf8")),
    );
  } catch {
    return;
  }
}

// SQLite holds the lock, so macOS frees it when its owner stops for any reason.
// Keep the result: the lock lasts until it is closed.
export function lockReleases(folder: string, timeout = 0) {
  const db = new DatabaseSync(join(folder, "release.lock"), { timeout });
  try {
    db.exec("BEGIN IMMEDIATE");
    return db;
  } catch (error) {
    db.close();
    const busy = 5;
    if ((error as { errcode?: number }).errcode !== busy) throw error;
  }
}

export function releaseDate(folder: string, commit: string) {
  const file = join(folder, "releases", commit, "release.json");
  // Releases made before this file existed have no date.
  if (!existsSync(file)) return;
  return z
    .object({ date: z.string().optional() })
    .parse(JSON.parse(readFileSync(file, "utf8"))).date;
}

// The ID that Git gives to a file or a folder, to compare it with GitHub's.
export function gitId(path: string): string {
  const folder = statSync(path).isDirectory();
  const content = folder
    ? Buffer.concat(
        readdirSync(path)
          .map((name) => {
            const stat = statSync(join(path, name));
            const tree = stat.isDirectory();
            const mode = tree
              ? "40000"
              : stat.mode & 0o100
                ? "100755"
                : "100644";
            return { name, mode, order: tree ? name + "/" : name };
          })
          .sort((a, b) =>
            Buffer.compare(Buffer.from(a.order), Buffer.from(b.order)),
          )
          .map(({ name, mode }) =>
            Buffer.concat([
              Buffer.from(`${mode} ${name}\0`),
              Buffer.from(gitId(join(path, name)), "hex"),
            ]),
          ),
      )
    : readFileSync(path);
  return createHash("sha1")
    .update(`${folder ? "tree" : "blob"} ${content.length}\0`)
    .update(content)
    .digest("hex");
}
