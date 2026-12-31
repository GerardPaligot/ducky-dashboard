import { worktreeReasons } from "../shared/launch.ts";
import { type Worktree } from "../shared/schema/worktrees.ts";
import { type Facts, restoreIt } from "./cleanup-git.ts";
import { type Published } from "./sources/roles.ts";

const hour = 3_600_000;
const week = 7 * 24 * hour;

// False for a date that is not known, because it can be recent.
export const isIdle = (time: number, now = Date.now()) => now - time >= hour;

export const unreadable = ({ missing }: Facts) =>
  "Git could not read it." +
  (missing ? restoreIt : " Run git status there to see why.");

type Verdict = Pick<Worktree, "group" | "note" | "reason" | "removable"> & {
  // Why an active one would also stay without its activity.
  doubt?: string;
};

export type Checked = Worktree &
  Pick<Facts, "path" | "missing" | "owners"> &
  Pick<Verdict, "doubt"> & {
    root: string;
    tool?: Facts["manager"];
  };

export function isPublished({ head }: Facts, there: Published) {
  return (
    there.pushed.has(head) ||
    there.heads
      .get(head)
      ?.some(
        (pr) =>
          pr.state === "OPEN" ||
          (pr.state === "MERGED" && pr.headRefOid === head),
      )
  );
}

export function openPR({ head, names }: Facts, there: Published) {
  return (
    names
      .flatMap((name) => there.branches.get(name) ?? [])
      .find((pr) => !pr.isCrossRepository || pr.headRefOid === head) ??
    there.heads.get(head)?.find((pr) => pr.state === "OPEN")
  );
}

const hidden =
  "Some commits are only in its history or in a submodule, on no branch that stays.";

const dateOf = (agent: { updatedAt: string }) =>
  Date.parse(agent.updatedAt) || 0;

// The owner knows a task better than a branch.
export function titleOf({ owners, pr, agents, branch, head, reading }: Facts) {
  if (reading) return "Reading folder";
  const [last] = agents
    .filter((agent) => agent.title && agent.talk === undefined)
    .sort((a, b) => dateOf(b) - dateOf(a));
  return (
    owners?.taskTitle ||
    pr?.title ||
    owners?.pullTitle ||
    last?.title ||
    branch ||
    "No branch · " + head.slice(0, 7)
  );
}

const stays = (group: Worktree["group"], note?: string) => ({
  group,
  note,
  removable: false,
});

// A push cannot save them.
const unreachable = (facts: Facts) =>
  facts.hidden ? hidden + " Run git reflog there to find them." : undefined;

// The group without a look at the last activity.
function settle(facts: Facts): Verdict {
  const { keep, problem, standing } = facts;
  if (problem) return stays("unknown", problem);
  if (facts.files || facts.commits) return stays("risk", unreachable(facts));
  if (facts.pr) return stays("waiting");
  if (keep) return stays("kept", keep);
  if (standing?.kind === "unsure") return stays("unknown", standing.note);
  if (standing?.kind === "open") return stays("waiting", standing.note);
  const reason = standing?.kind === "finished" ? standing.reason : "inactive";
  return { group: "safe", reason, removable: true };
}

export function classify(facts: Facts, now: number): Verdict {
  const { keep, problem, locked, branch, commits, standing } = facts;
  const { activeAt = 0 } = facts;
  if (facts.missing) {
    const note =
      (keep && keep + " Restore its folder, then refresh the page.") ??
      (locked
        ? "It is locked in Git. Run git worktree unlock first."
        : (problem ??
          (facts.hidden
            ? hidden + restoreIt
            : !branch && commits !== 0
              ? "It has no branch, and its commits may be nowhere else. Create a branch from its commit first."
              : undefined)));
    return { group: "missing", note, removable: !note };
  }
  if (facts.running) return stays("active", worktreeReasons.occupied);
  if (facts.design) return stays("waiting", facts.design);
  const settled = settle(facts);
  if (facts.reading && settled.group === "safe")
    return { group: "reading", removable: true };
  if (standing?.kind === "finished" || now - activeAt >= week) return settled;
  if (settled.group === "safe" && isIdle(activeAt, now))
    return { group: "recent", removable: true };
  const lost = unreachable(facts);
  return {
    ...stays(
      "active",
      lost && "There was activity in the last seven days. " + lost,
    ),
    doubt: settled.note,
  };
}
