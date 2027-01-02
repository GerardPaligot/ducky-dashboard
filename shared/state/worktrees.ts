// Where the page Worktrees shows a worktree, why, and what its removal takes away.
import { codeName, toolNames } from "../../services/index.ts";
import {
  type Worktree,
  type WorktreeList,
  type WorktreePlace,
  type WorktreeReason,
} from "../schema/worktrees.ts";

export const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

// In the order of the page.
export const sections = {
  ready: "Ready to clean",
  look: "Needs a look",
  use: "In use",
};

export type SectionName = keyof typeof sections;

export function sectionOf({ group, kept }: Worktree): SectionName {
  if (group === "missing") return "look";
  if (kept) return "use";
  if (group === "safe") return "ready";
  return group === "risk" || group === "unknown" ? "look" : "use";
}

// The mark of the owner protects files, and a missing folder has none.
export const canSelect = ({ removable, kept, group }: Worktree) =>
  removable && (!kept || group === "missing");

// A worktree of the task or the pull request, or any one without them.
export const belongs = (w: Worktree, { taskId, pull }: WorktreePlace) =>
  (!taskId || !!w.taskIds?.includes(taskId)) &&
  (!pull || !!w.pulls?.includes(pull));

// The ones that nobody needs any more.
export const readyWorktrees = (
  list?: WorktreeList,
  place: WorktreePlace = {},
) =>
  list?.worktrees.filter(
    (w) => sectionOf(w) === "ready" && canSelect(w) && belongs(w, place),
  ) ?? [];

const reasons: Record<WorktreeReason, string> = {
  "task-complete": "Task complete",
  "pr-merged": "Pull request merged",
  "pr-closed": "Pull request closed",
  inactive: "No activity for seven days",
  "look-over": "Its look is over",
};

// Such as "2 files are".
export const are = (count: number, one: string) =>
  `${plural(count, one)} ${count === 1 ? "is" : "are"}`;

function riskOf({ alone, files = 0, commits = 0 }: Worktree) {
  const lost = [
    files && are(files, "file") + " not committed",
    commits &&
      are(commits, "commit") +
        " not " +
        (alone ? "in the default branch" : "on " + codeName()),
  ].filter(Boolean);
  const them = files + commits === 1 ? "it" : "them";
  const save = files
    ? alone
      ? "Commit and merge"
      : "Commit and push"
    : alone
      ? "Merge"
      : "Push";
  return `${lost.join(" and ")}. ${save} ${them}, or discard ${them} if you do not need ${them}.`;
}

// Why a worktree is in its section, and what the owner can do about it.
export function reasonOf(w: Worktree): string {
  const { group, kept, note, pr, reason = "inactive" } = w;
  if (kept && group !== "missing")
    return (
      "Kept by you" + (w.files || w.commits ? ". " + (note ?? riskOf(w)) : "")
    );
  if (note) return note;
  switch (group) {
    case "safe":
      return reasons[reason];
    case "risk":
      return riskOf(w);
    case "missing":
      return `Its folder is gone, but Git still lists it. Select it to forget it, or run git worktree repair <new path> if you moved it.`;
    case "unknown":
      return "Ducky could not check everything there. Refresh to try again.";
    case "active":
      return (
        "There was activity in the last seven days." +
        (w.files || w.commits ? " " + riskOf(w) : "")
      );
    case "recent":
      return `Nothing to lose, but used in the last 7 days. Last used on ${new Date(w.activeAt!).toLocaleDateString([], { dateStyle: "medium" })}.`;
    case "reading":
      return "Agents read the whole project here, and the next look uses it again. You can remove it when no agent works there.";
    case "waiting":
      return pr
        ? `Its pull request #${pr.number} is open.`
        : "Its task is still open.";
    case "kept":
      return "Ducky never removes it.";
  }
}

// What goes away with these folders.
export function lossNotes(folders: Pick<Worktree, "agents" | "manager">[]) {
  const talks = folders.flatMap((w) =>
    w.agents.filter((a) => a.talk !== undefined),
  ).length;
  const one = folders.length === 1;
  return [
    folders.length > 0 &&
      `Everything in ${one ? "this folder" : "these folders"} is deleted, with the files that Git ignores, such as local settings.`,
    folders.some((w) => w.manager) &&
      toolNames("and") + " close the agents and terminals there.",
    talks > 0 &&
      `${talks === 1 ? "A conversation" : `${talks} conversations`} with the Chief of Staff ${talks === 1 ? "goes" : "go"} away with ${one ? "it" : "them"}, and nobody can read ${talks === 1 ? "it" : "them"} any more.`,
  ].filter((note) => note !== false);
}
