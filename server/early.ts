// A step of a plan that starts from the committed code of other steps, before their merge.
import { exists } from "./computers/disk.ts";
import { launchBranch } from "../shared/launch.ts";
import { type EarlyStart } from "../shared/schema/early.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { pushRef, startRef } from "./git-joins.ts";
import { isInside } from "./own-changes.ts";
import { type EarlierStep, type Verdict, wait } from "./plans-steps.ts";
import { type Services } from "./services.ts";
import { silent } from "./slots.ts";
import { createStarts } from "./starts.ts";
import { type Stores } from "./storage/index.ts";
import { git as unreadGit } from "./turns.ts";
import { busy } from "./worktrees.ts";
import { type Rooted } from "./located.ts";

type Known = Pick<
  Stores,
  | "designs"
  | "ownBots"
  | "plans"
  | "projects"
  | "roadmaps"
  | "splits"
  | "workflows"
>;

// Removes the commits that `keepCommit` and `keepPush` hold for tasks that are over: they have
// the merged code, their start was refused or given up, or their worktree is gone.
export async function dropStarts(
  { disk, git }: Pick<Services, "disk" | "git">,
  { designs, ownBots, plans, projects, roadmaps, splits, workflows }: Known,
  root: string,
) {
  const starts = createStarts({ ownBots, plans, roadmaps, splits });
  const isOver = async (id: string) => {
    if (workflows.run(id)?.early?.end) return true;
    if (starts.get(id)?.state.kind === "waiting") return false;
    // The builder of a design comes later, in the worktree of its designer.
    const record =
      projects.assignment(id) ??
      projects.assignment(designs.ofWork(id)?.id ?? "");
    if (!record) return true;
    // It throws when the computer of the worktree does not answer, so its commit stays.
    return !!record.workspaceId && !(await exists(disk, record.workspaceId));
  };
  for (const [at, drop] of [
    [startRef(""), git.dropCommit],
    [pushRef(""), git.dropPush],
  ] as const)
    for (const ref of (await git.refs(root, [at])).keys()) {
      const id = ref.slice(at.length);
      if (await isOver(id)) await drop(root, id);
    }
}

export function createJoining(
  services: Pick<Services, "disk" | "git">,
  stores: Known,
) {
  const { git } = services;
  const { projects, workflows } = stores;
  // The commits that did not fit together, for each step that waits. They still do not
  // until one of them moves.
  const conflicts = new Map<string, { key: string; title: string }>();

  // The code to start from: its last commit, or the one that its reviewers read while an
  // agent still changes it, because a fix that is half done did not pass the checks.
  async function tipOf(id: string, root: string, catalog: Catalog) {
    const reviewed = workflows.run(id)!.local!.commit!;
    const code = projects.assignment(id);
    const branches = await git.branchesOf(root, launchBranch(id));
    if (
      branches.length !== 1 ||
      !code?.workspaceId ||
      silent(catalog, code.orchestrator) ||
      busy(
        ...([catalog, code.workspaceId] as const),
        projects.allAssignments(),
        projects.publications(),
      )
    )
      return reviewed;
    const tip = await git.commitAt(root, "refs/heads/" + branches[0]);
    return (await isInside(git, root, reviewed, tip)) ? tip : reviewed;
  }

  // One commit with the default branch and the code of these steps. Nothing when the default
  // branch has all of it.
  async function joinStart(
    id: string,
    steps: EarlierStep[] = [],
    main: string,
    { root, sourceId }: Pick<Rooted, "root" | "sourceId">,
    catalog: Catalog,
  ): Promise<{ early?: EarlyStart } | Verdict> {
    if (!steps.length) return {};
    try {
      const latest = await git.commitAt(root, main);
      const from: EarlyStart["from"] = [];
      for (const { id, taskId, title } of steps)
        from.push({
          ...{ id, taskId, title },
          commit: await tipOf(id, root, catalog),
        });
      const key = [latest, ...from.map((f) => f.commit)].join();
      const known = conflicts.get(id);
      if (known?.key === key) return conflicting(known.title);
      conflicts.delete(id);
      let start = latest;
      for (const { commit, title } of from) {
        if (await isInside(git, root, commit, start)) continue;
        if (await isInside(git, root, start, commit)) {
          start = commit;
          continue;
        }
        const { paths, tree } = await git.tryJoin(root, start, commit);
        if (paths.length) {
          conflicts.set(id, { key, title });
          return conflicting(title);
        }
        start = await git.commitJoin(root, tree, [start, commit]);
      }
      if (start === latest) return {};
      await dropStarts(services, stores, root).catch(() => {});
      await git.keepCommit(root, id, start);
      const below = steps.map((s) => workflows.run(s.id)?.early?.depth ?? 0);
      return {
        early: {
          ...{ start, depth: 1 + Math.max(...below), from },
          ...(workflows.stacks(sourceId) && { opens: "stack" }),
        },
      };
    } catch {
      return wait(unreadGit);
    }
  }
  return { joinStart };
}

const conflicting = (title: string) =>
  wait(
    `The code of “${title}” conflicts with other code that this step needs, so it waits for the merges.`,
  );
