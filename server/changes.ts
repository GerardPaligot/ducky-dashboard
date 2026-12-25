import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { type AgentChanges, type FilePatch } from "../shared/schema/changes.ts";
import { defaultBranch } from "./orchestrators/index.ts";

const execute = promisify(execFile);

const fileLimit = 300;

const patchLimit = 200_000;

// Read-only. A repository's own diff programs never run.
async function git(cwd: string, ...args: string[]) {
  const { stdout } = await execute("git", ["--no-optional-locks", ...args], {
    cwd,
    timeout: 15000,
    maxBuffer: 33554432,
    encoding: "utf8",
  });
  return stdout;
}

const plain = ["--no-ext-diff", "--no-textconv", "--no-renames", "--no-color"];

async function locate(cwd: string) {
  const root = (await git(cwd, "rev-parse", "--show-toplevel")).replace(
    /\n$/,
    "",
  );
  const branch = await defaultBranch(root);
  // Without a default branch, only work that is not committed can be shown.
  const commit = branch
    ? (await git(root, "merge-base", "HEAD", branch)).trim()
    : "HEAD";
  return { root, commit, base: branch ?? "the last commit" };
}

const untracked = async (root: string) =>
  (await git(root, "ls-files", "--others", "--exclude-standard", "-z"))
    .split("\0")
    .filter(Boolean);

async function lines(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 1_000_000) return;
  const content = await readFile(path, "utf8");
  if (content.includes("\0")) return;
  return content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
}

// Counts the files that changed since `known`, a branch that GitHub has.
export async function countChanges(root: string, known: string) {
  const commit = (await git(root, "merge-base", "HEAD", known)).trim();
  const [names, created] = await Promise.all([
    git(root, "diff", ...plain, "--name-only", "-z", commit, "--"),
    untracked(root),
  ]);
  return names.split("\0").filter(Boolean).length + created.length;
}

const states = { A: "added", D: "deleted" } as const;

export async function readChanges(cwd: string): Promise<AgentChanges> {
  const { root, commit, base } = await locate(cwd);
  const [names, counts, created] = await Promise.all([
    git(root, "diff", ...plain, "--name-status", "-z", commit, "--"),
    git(root, "diff", ...plain, "--numstat", "-z", commit, "--"),
    untracked(root),
  ]);
  const totals = new Map(
    counts
      .split("\0")
      .filter(Boolean)
      .map((row) => {
        const [added, removed, ...path] = row.split("\t");
        return [
          path.join("\t"),
          added === "-"
            ? {}
            : { added: Number(added), removed: Number(removed) },
        ] as const;
      }),
  );
  const fields = names.split("\0").filter(Boolean);
  const files: AgentChanges["files"] = [];
  for (let i = 0; i + 1 < fields.length; i += 2)
    files.push({
      path: fields[i + 1],
      status: states[fields[i] as keyof typeof states] ?? "changed",
      ...totals.get(fields[i + 1]),
    });
  const room = Math.max(0, fileLimit - files.length);
  const fresh = await Promise.all(
    created.slice(0, room).map(async (path) => {
      const added = await lines(join(root, path)).catch(() => undefined);
      return {
        path,
        status: "added" as const,
        ...(added === undefined ? {} : { added, removed: 0 }),
      };
    }),
  );
  const shown = [...files.slice(0, fileLimit), ...fresh].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
  return {
    base,
    files: shown,
    hidden: files.length + created.length - shown.length,
  };
}

// Undefined when the file is not among the changes, so no other file can be read.
export async function readPatch(
  cwd: string,
  path: string,
): Promise<FilePatch | undefined> {
  const { root, commit } = await locate(cwd);
  let patch = await git(
    root,
    "--literal-pathspecs",
    "diff",
    ...plain,
    commit,
    "--",
    path,
  );
  if (!patch) {
    if (!(await untracked(root)).includes(path)) return;
    // Git exits with 1 when the two sides differ, which they always do here.
    patch = await git(
      root,
      "diff",
      "--no-index",
      ...plain,
      "--",
      "/dev/null",
      path,
    ).catch((error: { code?: unknown; stdout?: string }) => {
      if (error.code !== 1 || !error.stdout) throw error;
      return error.stdout;
    });
  }
  return { patch: patch.slice(0, patchLimit), cut: patch.length > patchLimit };
}
