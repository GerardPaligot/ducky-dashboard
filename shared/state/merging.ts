// What the owner reads before a merge, on the page and in a terminal.
import { codeName, tasksOf } from "../../services/index.ts";
import { healthLabel, healthOf, redOf, repairOf } from "../health.ts";
import { codeNameAt, repositoryOf } from "../links.ts";
import { type MergeMethod, type MergeOffer } from "../schema/merges.ts";
import { type Side } from "../schema/overlaps.ts";
import { type PR } from "../schema/pulls.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { taskName } from "../tasks.ts";
import {
  inConflict,
  itemsOf,
  leftOutOf,
  overlapsOf,
  type Seen,
} from "./overlaps.ts";
import { prEntry } from "./work.ts";

export const methodNames: Record<MergeMethod, string> = {
  merge: "Create a merge commit",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
};

// Says that the branch it goes into is broken or was not tested. The merge can be the
// repair, so it stays possible.
export function redNote(pr: PR, into: string | undefined, data: Snapshot) {
  const health = healthOf(repositoryOf(pr.url), data);
  const red = health && redOf(health);
  if (!health || !red || health.branch !== into) return;
  const repairs = repairOf(health, data)?.pull?.url === pr.url;
  return (
    healthLabel(health, red) +
    (repairs
      ? ", and this pull request repairs it."
      : `. You can still merge${red.kind === "broken" ? ", for example if this repairs it" : ""}.`)
  );
}

export const sideName = ({ taskIds }: Side) =>
  taskIds.map(taskName).join(", ") || "Another task";

// What a merge does to the other tasks. It never says that one is safe. A project can lack
// an item that the overview has.
export function mergeOverlaps(pr: PR, data: Snapshot, shown: Snapshot) {
  const list = overlapsOf(prEntry(pr), data);
  const leftOut = leftOutOf(pr, data);
  if (!list.length && !leftOut.length) return;
  const names = (some: Seen[]) => [
    ...new Set(
      some.flatMap(({ other }) => {
        const here = itemsOf(other, shown);
        const items = here.length ? here : itemsOf(other, data);
        return items.length
          ? items.map((e) => e.value.title)
          : [sideName(other)];
      }),
    ),
  ];
  const conflicts = names(list.filter(inConflict));
  return {
    conflicts: {
      title: "After this merge, these tasks will have conflicts",
      items: conflicts,
    },
    unsure: {
      title: "Ducky could not compare everything with these tasks",
      items: names(list.filter((seen) => !inConflict(seen))).filter(
        (name) => !conflicts.includes(name),
      ),
    },
    local: list.some((seen) => seen.mine.local)
      ? `Ducky compared the worktree of this pull request, which is newer than the commit on ${codeName()}. The merge leaves out that newer work.`
      : undefined,
    outdated: list.some((seen) => seen.outdated),
    leftOut: leftOut.map(
      ({ name, count }) =>
        `Ducky compares the 20 most recent tasks in progress of a project. It left out ${count === 1 ? "1 task" : count + " tasks"} of ${name}.`,
    ),
  };
}

export const branchNote = ({
  deletesBranch,
  url,
}: Pick<MergeOffer, "deletesBranch" | "url">) =>
  deletesBranch
    ? `${codeNameAt(url)} deletes the branch.`
    : "The branch stays.";

export const stillAtWork = (count: number) =>
  `${count === 1 ? "This agent is" : "These agents are"} not done. The merge leaves out what is not pushed yet.`;

// The task of a pull request that no service closes with the merge.
export function staysOpen({ taskId, taskIds = [] }: PR) {
  const stays = [taskId, ...taskIds].find(
    (id) => id && !tasksOf(id).closedByMerge,
  );
  return stays && `Its ${tasksOf(stays).words.untitled} stays open.`;
}

export const pausedStarts =
  "Planned starts are paused, so nothing starts by itself.";

export const olderProof = "About an older commit";
