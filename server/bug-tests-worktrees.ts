// Removes the worktree of an agent of a test on known bugs, once nothing in it can be lost. The
// page Worktrees keeps its own rules, which wait for a week.
import { isLaunchBranch, launchBranch } from "../shared/launch.ts";
import { type TestJob } from "../shared/schema/bug-tests.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { isGone } from "./computers/disk.ts";
import { type Catalog, real } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { busy } from "./worktrees.ts";
import { rootAt, rootsOf } from "./located.ts";

// What became of the worktree, or nothing when Ducky has to look again.
export async function clearWorktree(
  {
    disk,
    git,
    orchestrators,
  }: Pick<Services, "disk" | "git" | "orchestrators">,
  { kept, projects }: Pick<Stores, "kept" | "projects">,
  catalog: Catalog,
  project: Pick<DuckyProject, "sourceId">,
  id: string,
  // The commit that its agent had to read.
  commit: string,
): Promise<TestJob["worktree"]> {
  const stays = (reason: string) => ({ kept: reason });
  const launch = projects.assignment(id);
  const tool = orchestrators.find((o) => o.id === launch?.orchestrator);
  // It started nothing that Ducky can find.
  if (!launch?.workspaceId || !tool) return stays("Ducky does not know it.");
  if (launch.existingAgentId || launch.worktreeId)
    return stays("Its agent shared it.");
  const root = rootAt(projects, project, launch);
  const path = await real(disk, launch.workspaceId);
  const rowOf = async () => {
    for (const [listed, row] of await git.worktrees(root))
      if ((await real(disk, listed)) === path) return { ...row, listed };
  };
  const row = await rowOf();
  if (!row)
    return (await isGone(disk, path))
      ? "removed"
      : stays("Git does not list it.");
  if (row.main) return stays("It is the main checkout.");
  if (row.locked) return stays("It is locked in Git.");
  if (kept.has(path)) return stays("You keep it.");
  const linked = await Promise.all(
    projects
      .all()
      .flatMap((p) =>
        [...rootsOf(projects, p), p.workspaceId].map((one) => real(disk, one)),
      ),
  );
  if (linked.includes(path)) return stays("A project in Ducky uses it.");
  // Without an answer of each tool, an agent can work there.
  if (catalog.errors.length) return;
  if (
    busy(catalog, path, projects.allAssignments(), projects.allPublications())
  )
    return stays("Another agent works there.");
  if (await git.uncommitted(path)) return stays("It has changes.");
  if (row.head !== commit && (await git.beyondOrigin(path, row.head)))
    return stays("It has a new commit.");
  const branch = launchBranch(id);
  const names = new Set([
    ...[branch, ...(await git.branchesOf(root, branch))],
    ...(isLaunchBranch(id, row.branch) ? [row.branch] : []),
  ]);
  for (const name of names) {
    const head = await git
      .commitAt(root, "refs/heads/" + name)
      .catch(() => undefined);
    if (head && head !== commit && (await git.beyondOrigin(root, head)))
      return stays("Its branch has a new commit.");
  }
  const own = await tool.worktrees(root);
  let handle: string | undefined;
  for (const one of own) if ((await real(disk, one)) === path) handle = one;
  if (!handle) return stays("Its tool does not list it.");
  // The answer proves nothing. Only the folder and the list of Git do.
  await tool.removeWorktree(handle).catch(() => {});
  return !(await rowOf()) && (await isGone(disk, path))
    ? "removed"
    : stays("Its tool did not remove it.");
}
