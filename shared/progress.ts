import { codeName } from "../services/index.ts";
import { type Agent } from "./schema/agents.ts";
import { type Progress, type Unpushed } from "./schema/progress.ts";

// What Ducky knows about the work of an agent.
export interface Facts {
  marked?: boolean;
  unpushed?: Unpushed;
  // The next step of its workflow takes over, or the workflow made its task ready.
  followed?: "next" | "ready";
  // Its answer names a security problem that was there before its pull request or does not
  // say if there is one, or Ducky could not read the answer.
  older?: "found" | "unread";
  // Every task of the agent is completed.
  completed?: boolean;
  // The number of its open pull request, or "closed" when none is left open.
  pull?: number | "closed";
  // Why Ducky could not check its worktree, or its pull requests.
  worktreeProblem?: string;
  pullProblem?: string;
}

// The first label that applies. The mark of the owner comes before the reasons
// that the owner saw when they marked it. Newer work on its task settles a failure
// and a result to read, but not work that is only on this Mac.
export function decide(
  {
    chat,
    status,
    unread,
    cleared,
    asksInTask,
  }: Pick<Agent, "asksInTask" | "chat" | "status" | "unread" | "cleared">,
  facts: Facts,
): Progress {
  if (chat) return { kind: "chat" };
  const { pull, worktreeProblem } = facts;
  const note = worktreeProblem ?? facts.pullProblem;
  if (status === "running") return { kind: "working" };
  if (facts.marked) return { kind: "finished", marked: true };
  // Its task says who answers.
  if (status === "waiting" && asksInTask) return { kind: "followed", note };
  if (status === "waiting" || (status === "failed" && !cleared))
    return { kind: "answer", note };
  // Nothing else says it: not the pull request, not its workflow, and not a merge.
  if (facts.older && status === "done" && unread)
    return {
      kind: "needs-you",
      note:
        facts.older === "unread"
          ? `Ducky could not read its last message. It can name a security problem that is already in the default branch, and nothing about it is on ${codeName()}. Open it in its tool.`
          : `It found a security problem that is already in the default branch, or did not say if there is one. Nothing about it is on ${codeName()}. Read its last message.`,
    };
  if (facts.followed === "next") return { kind: "followed", note };
  // The end of work that stays on this Mac says itself that nobody merged it.
  if (facts.unpushed && !(facts.unpushed.alone && facts.followed))
    return { kind: "not-pushed", note };
  if (
    !worktreeProblem &&
    (facts.completed || (pull === "closed" && !facts.pullProblem))
  )
    return { kind: "finished" };
  if (status === "done" && unread && !cleared && !facts.followed)
    return { kind: "unread", note };
  if (typeof pull === "number") return { kind: "pull", prNumber: pull, note };
  return note ? { kind: "unchecked", note } : { kind: "finished" };
}

// `cleared` stays only on an agent that would need the owner without it, so the page
// never explains it, or offers to undo it, for nothing.
export function withProgress(agent: Agent, facts: Facts): Agent {
  const progress = decide(agent, facts);
  const before = decide({ ...agent, cleared: undefined }, facts);
  return {
    ...agent,
    // The work in the main folder is not its work.
    unpushed: agent.chat ? undefined : facts.unpushed,
    progress,
    cleared: asks(before) && !asks(progress) ? agent.cleared : undefined,
  };
}

// Only the overview knows the facts. Without it, the status still tells some.
export const progressOf = (agent: Agent): Progress =>
  agent.progress ??
  decide(agent, { worktreeProblem: "Ducky has not checked its work yet." });

const labels = {
  working: "Working",
  chat: "Project chat",
  answer: "Needs an answer",
  followed: "In a workflow",
  "needs-you": "Needs you",
  "not-pushed": "Not pushed",
  unread: "To read",
  unchecked: "Not checked",
  finished: "Finished",
};

export function progressLabel(agent: Agent) {
  const progress = progressOf(agent);
  if (progress.kind === "pull") return `PR #${progress.prNumber} open`;
  return progress.kind === "not-pushed" && agent.unpushed?.alone
    ? "Not merged"
    : labels[progress.kind];
}

const tones = {
  working: "running",
  chat: "blue",
  answer: "waiting",
  followed: "blue",
  "needs-you": "waiting",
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

const asks = ({ kind }: Progress) =>
  ["answer", "needs-you", "not-pushed", "unread"].includes(kind);

export const needsOwner = (agent: Agent) => asks(progressOf(agent));

const count = (n: number, name: string) => `${n} ${name}${n === 1 ? "" : "s"}`;

export const unpushedText = ({ files, commits, branch }: Unpushed) =>
  [
    ...(files ? [count(files, "uncommitted file")] : []),
    ...(commits ? [count(commits, "commit")] : []),
  ].join(" and ") + (branch ? ` on ${branch}` : "");
