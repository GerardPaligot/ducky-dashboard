import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type AgentChanges, type FilePatch } from "../shared/schema/changes.ts";
import { type Git } from "./git.ts";
import { defaultBranch } from "./orchestrators/index.ts";

const fileLimit = 300;

const patchLimit = 200_000;

async function locate(git: Git, cwd: string) {
  const root = await git.topFolder(cwd);
  const branch = await defaultBranch(git, root);
  // Without a default branch, only work that is not committed can be shown.
  const commit = branch ? await git.mergeBase(root, branch) : "HEAD";
  return { root, commit, base: branch ?? "the last commit" };
}

async function lines(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 1_000_000) return;
  const content = await readFile(path, "utf8");
  if (content.includes("\0")) return;
  return content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
}

// Counts the files that changed since `known`, a branch that the code service has.
export async function countChanges(git: Git, root: string, known: string) {
  const commit = await git.mergeBase(root, known);
  const [changed, created] = await Promise.all([
    git.changedSince(root, commit),
    git.untracked(root),
  ]);
  return changed.length + created.length;
}

const states = { A: "added", D: "deleted" } as const;

export async function readChanges(
  git: Git,
  cwd: string,
): Promise<AgentChanges> {
  const { root, commit, base } = await locate(git, cwd);
  const [changed, totals, created] = await Promise.all([
    git.statusSince(root, commit),
    git.linesSince(root, commit),
    git.untracked(root),
  ]);
  const files: AgentChanges["files"] = changed.map(({ status, path }) => ({
    path,
    status: states[status as keyof typeof states] ?? "changed",
    ...totals.get(path),
  }));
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
  git: Git,
  cwd: string,
  path: string,
): Promise<FilePatch | undefined> {
  const { root, commit } = await locate(git, cwd);
  let patch = await git.patchSince(root, commit, path);
  if (!patch) {
    if (!(await git.untracked(root)).includes(path)) return;
    patch = await git.patchOfNew(root, path);
  }
  return { patch: patch.slice(0, patchLimit), cut: patch.length > patchLimit };
}
