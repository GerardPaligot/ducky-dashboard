import { existsSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import {
  type Worktree,
  type WorktreeList,
} from "../shared/schema/worktrees.ts";
import { type Git } from "./git.ts";
import { uncheckedTools } from "./messages.ts";
import {
  real,
  type Catalog,
  type Source,
  countHere,
} from "./orchestrators/index.ts";
import { type Owners, type Standing } from "./owners.ts";
import { type Projects } from "./services.ts";
import { inBatches } from "./sources/cache.ts";
import { type Push } from "./sources/roles.ts";

export const restoreIt =
  " Run git worktree repair or restore its folder first.";

export const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(folder + sep);

// Any other error means that Ducky cannot tell, so it throws.
export const isGone = (path: string) =>
  lstat(path).then(
    () => false,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return true;
      throw error;
    },
  );

export interface Row {
  // As Git names it. `id` is the real path.
  path: string;
  id: string;
  branch: string;
  head: string;
  main: boolean;
  locked: boolean;
}

export interface Repository {
  source: Source;
  // Every project that uses it.
  sourceIds: string[];
  // Where Git commands run when the worktree itself may be gone.
  root: string;
  rows: Row[];
}

export interface Facts extends Row {
  missing: boolean;
  // Why Ducky cannot tell whether work would be lost.
  problem?: string;
  // Why Ducky never removes it, even when nothing would be lost.
  keep?: string;
  running: boolean;
  // Why a design there still needs the owner. Only this folder has its file.
  design?: string;
  agents: Catalog["agents"];
  activeAt?: number;
  committedAt?: number;
  files?: number;
  commits?: number;
  submodules: boolean;
  // Commits that only its private Git folder has: on no branch, or in a submodule.
  hidden: number;
  // The branches that contain its commit in the last fetch, and its own names.
  pushes: Push[];
  names: string[];
  pr?: Worktree["pr"];
  manager?: { id: OrchestratorId; path: string };
  // Absent for the main checkout, and before a removal that they would not change.
  owners?: Owners;
  // Absent when it would not change the group.
  standing?: Standing;
}

export async function listRows(git: Git, cwd: string): Promise<Row[]> {
  return Promise.all(
    [...(await git.worktrees(cwd))].map(async ([path, row]) => ({
      ...row,
      path,
      id: await real(path),
    })),
  );
}

// Two projects can share a repository. Its main checkout names it.
export async function findRepositories(
  git: Git,
  catalog: Catalog,
  projects: Projects,
) {
  const errors: (WorktreeList["errors"][number] & { sourceId: string })[] = [];
  const found = new Map<string, Repository>();
  const folders = [...catalog.workspaces.keys()];
  const unlisted: string[] = [];
  await Promise.all(
    catalog.sources.map(async (source) => {
      if (!source.git) return;
      const { enabled } = source;
      const { id, name } = source.project;
      if (!isAbsolute(id)) {
        if (enabled)
          errors.push({
            sourceId: id,
            project: name,
            reason: "It is on another computer. Ducky only checks this Mac.",
          });
        return;
      }
      try {
        const rows = await listRows(git, id);
        for (const row of rows)
          // One that Ducky cannot look at may exist.
          if (!(await isGone(row.id).catch(() => false))) folders.push(row.id);
        if (!enabled || !rows.length) return;
        const [first] = rows;
        const known = found.get(first.id);
        const sourceIds = [...(known?.sourceIds ?? []), id];
        found.set(
          first.id,
          known && id !== first.id
            ? { ...known, sourceIds }
            : { source, sourceIds, root: first.main ? first.id : id, rows },
        );
      } catch {
        if (!(await isGone(id).catch(() => false))) unlisted.push(name);
        if (enabled)
          errors.push({
            sourceId: id,
            project: name,
            reason: "Git could not list its worktrees. Check its folder.",
          });
      }
    }),
  );
  // A tool that is down hides the projects that only it knows.
  if (catalog.errors.length)
    for (const id of projects.enabled())
      if (!catalog.sources.some((s) => s.project.id === id))
        errors.push({
          sourceId: id,
          project: basename(id),
          reason: uncheckedTools(catalog),
        });
  return { repositories: [...found.values()], errors, folders, unlisted };
}

// The folder that Git deletes with a worktree. It exists even when the worktree is gone.
async function privateFolder(shared: Promise<string>, { main, path }: Row) {
  const common = await shared;
  if (main) return real(common);
  const parent = join(common, "worktrees");
  for (const name of await readdir(parent)) {
    const dir = join(parent, name);
    const link = await readFile(join(dir, "gitdir"), "utf8").catch(() => "");
    if (link && resolve(dir, link.replace(/\n$/, "")) === join(path, ".git"))
      return real(dir);
  }
  throw Error();
}

// A submodule name can contain slashes, and a submodule can have its own.
async function findModules(folder: string): Promise<string[]> {
  if (await isGone(folder)) return [];
  const entries = await readdir(folder, { withFileTypes: true });
  const names = entries.map((e) => e.name);
  if (names.includes("HEAD") && names.includes("objects"))
    return [folder, ...(await findModules(join(folder, "modules")))];
  const inner = entries.filter((e) => e.isDirectory());
  return (
    await Promise.all(inner.map((e) => findModules(join(folder, e.name))))
  ).flat();
}

// The commits that only this submodule has. A tag that was fetched is proof, but it
// looks like a local one. So a commit made here needs a branch of the remote.
async function countUnpushed(git: Git, module: string) {
  const history = await git.moduleHistory(module);
  const list = (rows: string[], ...known: string[]) =>
    git.moduleCommits(
      module,
      new Set(rows.map((r) => r.split(" ")[0])),
      ...known,
    );
  const made = history.filter(
    (row) => !/^\w+ (checkout|clone|reset):/.test(row),
  );
  return new Set([
    ...(await list(history, "--all", "--not", "--tags")),
    ...(await list(made, "--not")),
  ]).size;
}

// Work that no file shows, and that Git deletes with the worktree.
async function readPrivate(git: Git, root: string, dir: string, facts: Facts) {
  const names = ["rebase-merge", "rebase-apply", "MERGE_HEAD"];
  if ([...names, "MERGE_AUTOSTASH"].some((n) => existsSync(join(dir, n))))
    facts.problem ??=
      "A rebase or a merge is not finished there. Finish or abort it.";
  const modules = await findModules(join(dir, "modules"));
  facts.submodules = modules.length > 0;
  for (const module of modules)
    facts.hidden += await countUnpushed(git, module);
  // The main checkout always stays.
  if (facts.main) return;
  const seen = new Set(await git.history(root, dir));
  const lost = (...known: string[]) =>
    git.lostWith(root, dir, seen, [facts.head, ...known]);
  let commits = await lost();
  if (commits.length) {
    // The branches stay, and their own history with them.
    const stay = new Set(await git.branchHistory(root));
    commits = await lost(...commits.filter((commit) => stay.has(commit)));
  }
  facts.hidden += commits.length;
}

// What the folder itself can tell. Facts that were read stay when a later one fails.
export async function readFolder(
  git: Git,
  root: string,
  common: Promise<string>,
  facts: Facts,
) {
  const { id } = facts;
  if (await isGone(join(id, ".git"))) {
    facts.problem ??=
      "Its .git file is gone, so Git cannot check it. Look at what is left in the folder, then delete the folder.";
    return;
  }
  const { top, folder: dir, head } = await git.placeOf(id);
  // With a broken .git, Git could answer for the repository around it.
  if ((await real(top)) !== id || head !== facts.head) throw Error();
  const own = await privateFolder(common, facts);
  if ((await real(dir)) !== own) {
    facts.problem ??=
      "Another repository is in its folder. Look at it, then move it elsewhere.";
    return;
  }
  const last = (await git.movedAt(id)) ?? (await git.committedAt(id, head));
  const times = [last * 1000];
  const { files, partial } = await git.statusOf(id);
  if (partial)
    facts.problem ??=
      "Git could not read everything there. Run git status there to see why.";
  facts.files = files.length;
  await inBatches(files.slice(0, 1000), async (file) => {
    // A deleted file has no date.
    const stat = await lstat(join(id, file.slice(3))).catch(() => undefined);
    if (stat) times.push(stat.mtimeMs);
  });
  facts.activeAt = Math.max(...times);
  const index = await git.indexed(id);
  await inBatches(
    index.filter((file) => /[a-zS]/.test(file.tag) || file.mode === "160000"),
    async ({ tag, mode, name }) => {
      const path = join(id, name);
      // Git leaves out changes in files with these marks. In a sparse checkout, the
      // marked files do not exist.
      if (/[a-zS]/.test(tag) && !(await isGone(path)))
        facts.problem ??=
          "Git ignores changes in some files there, marked skip-worktree or assume-unchanged. Check them first.";
      if (mode !== "160000") return;
      const stat = await lstat(join(path, ".git")).catch(() => undefined);
      if (stat?.isDirectory())
        facts.problem ??=
          "Another repository is inside it, and Ducky cannot check its commits. Look at that repository in a terminal first.";
    },
  );
  await readPrivate(git, root, own, facts);
}

// What stays in Git when the folder is gone.
export async function readMissing(
  git: Git,
  root: string,
  common: Promise<string>,
  facts: Facts,
) {
  facts.activeAt = (await git.committedAt(root, facts.head)) * 1000;
  const dir = await privateFolder(common, facts);
  // Reasons about the tools do not count, because Git removes this entry itself.
  facts.problem = undefined;
  await readPrivate(git, root, dir, facts);
  if (await git.hasStaged(root, dir))
    facts.problem ??= "It has staged changes that are in no commit.";
  if (facts.problem) facts.problem += restoreIt;
}

// The same for a folder without a code service, where only the default branch counts.
export function readCommitsHere(git: Git, root: string, facts: Facts) {
  const { head, branch } = facts;
  if (branch) facts.names = [branch];
  return countHere(git, root, head);
}

// How many commits the last fetch did not see. The code service decides later.
export async function readCommits(
  git: Git,
  root: string,
  base: string | null,
  upstreams: Promise<Map<string, string>>,
  facts: Facts,
) {
  const { head, branch } = facts;
  const count = (known: string) => git.countBeyond(root, head, known);
  if (branch) {
    const upstream = (await upstreams).get(branch);
    facts.names = [branch];
    // A new branch can follow the default one, whose pull requests are not its own.
    if (upstream && "origin/" + upstream !== base) facts.names.push(upstream);
  }
  const ahead = base ? await count("refs/remotes/" + base) : undefined;
  if (ahead === 0) {
    if (branch || !base?.startsWith("origin/")) return 0;
    // Nothing else holds this commit, so the code service has to confirm its default
    // branch.
    const tip = await git.tipOf(root, "refs/remotes/" + base);
    facts.pushes = [{ head, tip, branch: base.slice("origin/".length) }];
    return 1;
  }
  const own = (name: string) => (facts.names.includes(name) ? 0 : 1);
  facts.pushes = (await git.originBranchesWith(root, head))
    .map((found) => ({ head, ...found }))
    .filter(({ branch }) => branch !== "HEAD")
    .sort((a, b) => own(a.branch) - own(b.branch))
    .slice(0, 20);
  return Math.max(1, (await count("--remotes=origin")) || (ahead ?? 0));
}
