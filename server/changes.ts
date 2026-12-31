import { join } from "node:path";
import { type Disk, infoOf } from "./computers/disk.ts";
import { type AgentChanges, type FilePatch } from "../shared/schema/changes.ts";
import { type Git } from "./git.ts";
import { type Services } from "./services.ts";
import { defaultBranch, forkHere } from "./orchestrators/index.ts";
import { ownStart, type OwnWork } from "./own-changes.ts";

const fileLimit = 300;

const patchLimit = 200_000;

// What the caller knows about the work of a worktree.
type Known = {
  // Its folder has no code service.
  alone?: boolean;
  // It started from code that was not merged yet.
  early?: OwnWork["early"];
};

async function locate(git: Git, cwd: string, { alone, early }: Known) {
  const root = await git.topFolder(cwd);
  if (alone) {
    const fork = await forkHere(git, root, "HEAD");
    return {
      ...{ root, commit: fork?.start ?? "HEAD" },
      base: fork?.base ?? "the last commit",
    };
  }
  const branch = await defaultBranch(git, root);
  // Without a default branch, only work that is not committed can be shown.
  const commit = !branch
    ? "HEAD"
    : early
      ? await ownStart(git, root, {
          ...{ commit: "HEAD", early },
          base: branch.slice("origin/".length),
        })
      : await git.mergeBase(root, branch);
  return { root, commit, base: branch ?? "the last commit" };
}

async function lines(disk: Disk, path: string) {
  const info = await infoOf(disk, path);
  if (info.kind !== "file" || info.size > 1_000_000) return;
  const content = (await disk.read(path)).bytes.toString("utf8");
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
  { disk, git }: Pick<Services, "disk" | "git">,
  cwd: string,
  known: Known = {},
): Promise<AgentChanges> {
  const { root, commit, base } = await locate(git, cwd, known);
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
      const added = await lines(disk, join(root, path)).catch(() => undefined);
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
  known: Known = {},
): Promise<FilePatch | undefined> {
  const { root, commit } = await locate(git, cwd, known);
  let patch = await git.patchSince(root, commit, path);
  if (!patch) {
    if (!(await git.untracked(root)).includes(path)) return;
    patch = await git.patchOfNew(root, path);
  }
  return { patch: patch.slice(0, patchLimit), cut: patch.length > patchLimit };
}
