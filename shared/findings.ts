import { reviews } from "./launch.ts";
import {
  agentIdOf,
  agentOf,
  endedLaunch,
  endOf,
  hasRested,
  launchesOn,
  type Pull,
  type Work,
} from "./launches.ts";
import { type Mark } from "./marker.ts";
import { type FindingKind } from "./schema/finding-kinds.ts";
import { type Finding, type Sent } from "./schema/findings.ts";
import { type Part } from "./schema/parts.ts";
import { type Assignment } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type ChangeType } from "./schema/results.ts";

// A review thread that starts with a robot comment.
export type Thread = {
  // Its first comment.
  id: number;
  resolved: boolean;
  comments: number;
  // A robot answered.
  answered: boolean;
  // No person wrote in it.
  robot: boolean;
  // What `server/results.ts` records of it: when it was written, the launch that its mark
  // names, and the commit that the last answer calls its fix, which can be shortened.
  at?: string;
  launch?: string;
  fix?: string;
  // The number, the kind and the part in its mark.
  number?: number;
  kind?: FindingKind;
  part?: Part;
};

export type Findings = {
  head: string;
  threads: Thread[];
  // The commits with a robot review whose text has a finding, which has no thread.
  inText?: string[];
  // The findings in the text of a review, and what else is recorded of the pull request.
  texts?: ({
    id: string;
    review: number;
    at: string;
    // The commit of its review.
    commit?: string;
  } & Partial<Mark>)[];
  pull?: {
    state: "OPEN" | "CLOSED" | "MERGED";
    mergedAt?: string;
    type: ChangeType;
    // Added and removed together.
    lines: number;
    files: number;
    // The commit of its base branch.
    base: string;
  };
};

export const openThreads = ({ threads }: Findings) =>
  threads.filter((t) => t.robot && !t.resolved).sort((a, b) => a.id - b.id);

export const latestSend = (pr: Pull, work: Work): Assignment | undefined =>
  launchesOn(pr, ["findings-fixer"], work).find((a) => a.status !== "failed");

// A tool that does not answer says nothing about the launches of the past.
const isRunning = (profiles: ProfileId[]) => (pr: Pull, work: Work) =>
  launchesOn(pr, profiles, work).some(
    (a) => endOf(a, { ...work, errors: {} }) === undefined,
  );

export const isReviewing = isRunning(reviews);

// An agent that can push to the branch, in any worktree.
export const isBeingFixed = isRunning([
  "review-fixer",
  "conflict-fixer",
  "docs-updater",
  "final-fixer",
  "block-fixer",
]);

// However old it is, because the message may have arrived.
function isUncertain(send: Assignment, work: Work) {
  if (send.status !== "uncertain" || send.ended) return false;
  const agent = agentOf(send, work);
  return agent
    ? agent.updatedAt === send.previousUpdate
    : endOf(send, work) === undefined;
}

// Whether the agent of a send may still work on it.
export const isSending = (send: Assignment, work: Work) =>
  isUncertain(send, work) || endOf(send, work) === undefined;

export function settledSend(pr: Pull, work: Work): Assignment | undefined {
  const send = latestSend(pr, work);
  return send && !isUncertain(send, work) ? endedLaunch(send, work) : undefined;
}

// The last work that a final check sent back.
export function settledFinish(pr: Pull, work: Work): Assignment | undefined {
  const [last] = launchesOn(pr, ["final-fixer"], work);
  return last && endedLaunch(last, work);
}

function resultOf(
  send: Assignment,
  { head, threads }: Findings,
  work: Work,
): Sent | undefined {
  const agentId = agentIdOf(send)!;
  if (isUncertain(send, work)) return { state: "uncertain", agentId };
  const end = endOf(send, work);
  if (end === undefined) return { state: "working", agentId };
  // A comment that was deleted since does not count.
  const live = (send.findings ?? []).flatMap(({ id, comments }) => {
    const now = threads.find((t) => t.id === id);
    return now ? [{ ...now, more: now.comments > comments }] : [];
  });
  if (!live.length) return;
  const open = live.filter((t) => !t.resolved);
  const answered = open.filter((t) => t.answered);
  const unchanged =
    head === send.revision &&
    open.length === live.length &&
    !answered.some((t) => t.more);
  // An agent can rest for a moment before it answers.
  if (unchanged && !hasRested(end, send.shown))
    return { state: "working", agentId };
  // The message says not to repeat an answer from before the send.
  const nothing = unchanged && answered.length < open.length;
  return {
    state: nothing ? "nothing" : "done",
    agentId,
    resolved: live.length - open.length,
    answered: answered.length,
    unanswered: open.length - answered.length,
  };
}

// What to say about the robot comments of a pull request, if there is something.
export function findingOf(
  pr: Pull,
  found: Findings,
  work: Work,
): Omit<Finding, "requestId"> | undefined {
  const open = openThreads(found).map((t) => t.id);
  const send = latestSend(pr, work);
  const sent = send && resultOf(send, found, work);
  if (!open.length && !sent) return;
  return {
    url: pr.url,
    open,
    reviewing: isReviewing(pr, work) || undefined,
    fixing: isBeingFixed(pr, work) || undefined,
    sent,
  };
}
