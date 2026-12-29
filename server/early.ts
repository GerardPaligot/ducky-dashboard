// A step of a plan that starts from the committed code of other steps, before their merge.
import { launchBranch } from "../shared/launch.ts";
import { type EarlyStart } from "../shared/schema/early.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { isInside } from "./own-changes.ts";
import { type EarlierStep, type Verdict, wait } from "./plans-steps.ts";
import { type Services } from "./services.ts";
import { silent } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { git as unreadGit } from "./turns.ts";
import { busy } from "./worktrees.ts";

export function createJoining(
  { git }: Pick<Services, "git">,
  { projects, workflows }: Pick<Stores, "projects" | "workflows">,
) {
  // The commits that did not fit together, for each step that waits. They still do not
  // until one of them moves.
  const conflicts = new Map<string, { key: string; title: string }>();

  // The code to start from: its last commit, or the one that its reviewers read while an
  // agent still changes it, because a fix that is half done did not pass the checks.
  async function tipOf(id: string, sourceId: string, catalog: Catalog) {
    const reviewed = workflows.run(id)!.local!.commit!;
    const code = projects.assignment(id);
    const branches = await git.branchesOf(sourceId, launchBranch(id));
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
    const tip = await git.commitAt(sourceId, "refs/heads/" + branches[0]);
    return (await isInside(git, sourceId, reviewed, tip)) ? tip : reviewed;
  }

  // One commit with the default branch and the code of these steps. Nothing when the default
  // branch has all of it.
  async function joinStart(
    id: string,
    steps: EarlierStep[],
    main: string,
    { sourceId }: Pick<DuckyProject, "sourceId">,
    catalog: Catalog,
  ): Promise<{ early?: EarlyStart } | Verdict> {
    try {
      const latest = await git.commitAt(sourceId, main);
      const from: EarlyStart["from"] = [];
      for (const { id, taskId, title } of steps)
        from.push({
          ...{ id, taskId, title },
          commit: await tipOf(id, sourceId, catalog),
        });
      const key = [latest, ...from.map((f) => f.commit)].join();
      const known = conflicts.get(id);
      if (known?.key === key) return conflicting(known.title);
      conflicts.delete(id);
      let start = latest;
      for (const { commit, title } of from) {
        if (await isInside(git, sourceId, commit, start)) continue;
        if (await isInside(git, sourceId, start, commit)) {
          start = commit;
          continue;
        }
        const { paths, tree } = await git.tryJoin(sourceId, start, commit);
        if (paths.length) {
          conflicts.set(id, { key, title });
          return conflicting(title);
        }
        start = await git.commitJoin(sourceId, tree, [start, commit]);
      }
      if (start === latest) return {};
      await git.keepCommit(sourceId, id, start);
      const below = steps.map((s) => workflows.run(s.id)?.early?.depth ?? 0);
      return { early: { start, depth: 1 + Math.max(...below), from } };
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
