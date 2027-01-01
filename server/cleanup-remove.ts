import { codeName } from "../services/index.ts";
import { computerOf, isFolder } from "../shared/places.ts";
import { worktreeReasons } from "../shared/launch.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import {
  type WorktreeKeeping,
  type WorktreeRemoval,
  type WorktreeResult,
} from "../shared/schema/worktrees.ts";
import { listRows, type Reads } from "./cleanup-git.ts";
import { type Checked, isIdle } from "./cleanup-groups.ts";
import {
  check,
  type Ducky,
  findAgents,
  openPlaces,
  workspacesOf,
} from "./cleanup-list.ts";
import { awayFrom } from "./linked.ts";
import { rootsOf } from "./located.ts";
import { isGone } from "./computers/disk.ts";
import { dropStarts } from "./early.ts";
import { type Git } from "./git.ts";
import { uncheckedTools } from "./messages.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { alone, busy } from "./worktrees.ts";

// How a removal ended.
export type Removed = Pick<WorktreeResult, "reason"> & {
  state: "removed" | "stayed" | "unconfirmed";
};

const chosen = "You chose to keep it.";

const usedThisHour = "It was used in the last hour.";

const usedThisWeek = "It was used in the last 7 days.";

export function refusal(
  row: Checked,
  { head, group }: WorktreeRemoval,
  now = Date.now(),
) {
  const missing = group === "missing";
  if (missing && !row.missing) return "Its folder is back.";
  if (!missing && row.missing) return "Its folder is gone.";
  if (row.head !== head) return "Its commit changed.";
  if (row.kept && !missing) return chosen;
  if (row.removable) {
    // Its task can be complete since then, which makes it safe at once.
    if (group === "recent")
      return isIdle(Date.parse(row.activeAt ?? ""), now)
        ? undefined
        : usedThisHour;
    return row.group === "recent" ? usedThisWeek : undefined;
  }
  if (row.note) return row.note;
  if (row.files) return "It has files that are not committed.";
  if (row.commits)
    return row.alone
      ? "It has commits that are not in the default branch."
      : `It has commits that are not on ${codeName()}.`;
  if (row.pr) return "Its pull request is open.";
  if (row.doubt) return row.doubt;
  return group === "recent" ? usedThisHour : usedThisWeek;
}

// The code service took a while to answer. Git keeps new files by itself, but not the
// rest.
async function changed(
  { designs, directory, kept, projects, services }: Ducky,
  { id, path, root, head, missing }: Checked,
  { group }: WorktreeRemoval,
) {
  const { disk } = services;
  const catalog = await directory();
  const row = (await services.git.worktrees(root)).get(path);
  if (!row || row.head !== head) return "Its commit changed.";
  if (row.locked) return "It is locked in Git.";
  if ((await isGone(disk, id)) !== missing) return "Its folder changed.";
  if (catalog.errors.length && !missing) return uncheckedTools(catalog);
  const away = awayFrom(catalog, computerOf(id));
  if (away) return away.reason;
  if (busy(catalog, id, projects.allAssignments(), projects.publications()))
    return worktreeReasons.occupied;
  if (workspacesOf(projects).has(id)) return "A project in Ducky uses it.";
  const design = missing
    ? undefined
    : (await openPlaces(disk, { designs, projects }))({
        id,
        branch: row.branch,
      });
  if (design) return design;
  // An agent can have started and finished since the check.
  if (
    group === "recent" &&
    (await findAgents(catalog))(id).some(
      ({ updatedAt }) => !isIdle(Date.parse(updatedAt)),
    )
  )
    return usedThisHour;
  // From another device.
  if (!missing && kept.has(id)) return chosen;
}

// A tool that stopped halfway leaves a folder without some of its files.
const isWhole = (git: Git, id: string) =>
  git.statusOf(id).then(
    ({ files }) => !files.some((file) => file.slice(0, 2).includes("D")),
    () => false,
  );

export function removeWorktree(
  ducky: Ducky,
  request: WorktreeRemoval,
): Promise<Removed> {
  const { disk, git } = ducky.services;
  const stayed = (reason: string): Removed => ({ state: "stayed", reason });
  const unsure = (reason: string): Removed => ({
    state: "unconfirmed",
    reason,
  });
  return alone(request.id, async () => {
    const found = await ducky
      .directory()
      .then((catalog) => check(ducky, catalog, { id: request.id }))
      .catch(() => undefined);
    if (!found)
      return stayed(
        "Ducky could not check this worktree, so it kept it. Try again.",
      );
    const [row] = found.worktrees;
    if (!row)
      return stayed(
        found.errors.length
          ? "Ducky could not read all the projects, so it kept this worktree. Try again."
          : "Git does not list this worktree in a project of Ducky. Refresh the page.",
      );
    const reason =
      refusal(row, request) ??
      (await changed(ducky, row, request).catch(
        () => "Ducky could not check it again.",
      ));
    if (reason) return stayed(reason + " Ducky kept this worktree.");

    const { path, root, tool } = row;
    const orchestrator = ducky.services.orchestrators.find(
      (o) => o.id === tool?.id,
    );
    // The answer proves nothing. Only the folder and the list of Git do.
    await (
      tool && orchestrator
        ? orchestrator.removeWorktree(tool.path)
        : git.removeWorktree(root, path)
    ).catch(() => {});
    const name = tool ? orchestratorNames[tool.id] : "Git";
    try {
      const listed = (await git.worktrees(root)).has(path);
      const gone = await isGone(disk, path);
      if (!listed && gone) {
        ducky.kept.forget(row.id);
        ducky.reading.forgetPath(row.id);
        // Another removal, or the next early start, does it again.
        await dropStarts(ducky.services, ducky, root).catch(() => {});
        return { state: "removed" };
      }
      if (listed && !gone && !(await isWhole(git, row.id)))
        return unsure(
          `${name} did not finish, and some files are deleted. Check ${row.id}.`,
        );
      if (listed && gone === row.missing)
        return stayed(
          tool
            ? `${name} did not remove it. Check it in ${name}, then refresh the page.`
            : `${name} did not remove it. Run git worktree remove in a terminal to see why.`,
        );
      return unsure(
        listed
          ? "Its folder is gone, but Git still lists it. Refresh the page."
          : `Git does not list it any more, but its folder is still there. Check ${row.id}.`,
      );
    } catch {
      return unsure(
        `Ducky could not confirm that ${name} removed it. Refresh the page.`,
      );
    }
  });
}

// Only Git answers, so the page does not wait for the tools and the services.
export function keepWorktree(
  reads: Reads,
  { kept, projects }: Pick<Ducky, "kept" | "projects">,
  request: WorktreeKeeping,
): Promise<Answer> {
  const { id } = request;
  // In order, so that the last choice stays.
  return alone("keep " + id, async () => {
    if (!request.kept) {
      kept.forget(id);
      return ok();
    }
    let unlisted = false;
    const lists = await Promise.all(
      [...projects.enabled()]
        .flatMap((sourceId) => rootsOf(projects, { sourceId }))
        .filter(isFolder)
        .map((source) =>
          listRows(reads, source).catch(() => {
            unlisted = true;
            return [];
          }),
        ),
    );
    const rows = lists.find((rows) => rows.some((row) => row.id === id));
    if (rows) {
      kept.keep({ id, root: rows[0].id });
      return ok();
    }
    return unlisted
      ? refuse(
          502,
          "Git could not list the worktrees of every project, so Ducky did not mark this one. Check the folders of your projects, then try again.",
        )
      : refuse(
          409,
          "Git does not list this worktree in a project of Ducky. Refresh the page.",
        );
  });
}
