import { type Agent } from "./schema/agents.ts";
import { type Progress, type Unpushed } from "./schema/progress.ts";

// What Ducky knows about the work of an agent.
export interface Facts {
  marked?: boolean;
  unpushed?: Unpushed;
  // Every task of the agent is completed.
  completed?: boolean;
  // The number of its open pull request, or "closed" when none is left open.
  pull?: number | "closed";
  // Why Ducky could not check its worktree, or its pull requests.
  worktreeProblem?: string;
  pullProblem?: string;
}

// The first label that applies. The mark of the owner comes before the reasons
// that the owner saw when they marked it.
export function decide(
  { status, unread }: Pick<Agent, "status" | "unread">,
  facts: Facts,
): Progress {
  const { pull, worktreeProblem } = facts;
  const note = worktreeProblem ?? facts.pullProblem;
  if (status === "running") return { kind: "working" };
  if (facts.marked) return { kind: "finished", marked: true };
  if (status === "waiting" || status === "failed")
    return { kind: "answer", note };
  if (facts.unpushed) return { kind: "not-pushed", note };
  if (
    !worktreeProblem &&
    (facts.completed || (pull === "closed" && !facts.pullProblem))
  )
    return { kind: "finished" };
  if (status === "done" && unread) return { kind: "unread", note };
  if (typeof pull === "number") return { kind: "pull", prNumber: pull, note };
  return note ? { kind: "unchecked", note } : { kind: "finished" };
}

// Only the overview knows the facts. Without it, the status still tells some.
export const progressOf = (agent: Agent): Progress =>
  agent.progress ??
  decide(agent, { worktreeProblem: "Ducky has not checked its work yet." });

const labels = {
  working: "Working",
  answer: "Needs an answer",
  "not-pushed": "Not pushed",
  unread: "To read",
  unchecked: "Not checked",
  finished: "Finished",
};

export function progressLabel(agent: Agent) {
  const progress = progressOf(agent);
  return progress.kind === "pull"
    ? `PR #${progress.prNumber} open`
    : labels[progress.kind];
}

const tones = {
  working: "running",
  answer: "waiting",
  "not-pushed": "waiting",
  unread: "done",
  pull: "blue",
  unchecked: "waiting",
  finished: "idle",
};

export function progressTone(agent: Agent) {
  const { kind } = progressOf(agent);
  return kind === "answer" && agent.status === "failed"
    ? "failed"
    : tones[kind];
}

export const needsOwner = (agent: Agent) =>
  ["answer", "not-pushed", "unread"].includes(progressOf(agent).kind);

const count = (n: number, name: string) => `${n} ${name}${n === 1 ? "" : "s"}`;

export const unpushedText = ({ files, commits, branch }: Unpushed) =>
  [
    ...(files ? [count(files, "uncommitted file")] : []),
    ...(commits ? [count(commits, "commit")] : []),
  ].join(" and ") + (branch ? ` on ${branch}` : "");
