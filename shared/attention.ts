import { type Activity, type ActivityKind } from "./schema/activity.ts";
import { type Agent } from "./schema/agents.ts";
import { type PR } from "./schema/pulls.ts";

// Reading an agent in its own tool ends "finished" and "failed".
export const agentOutcome = (agent: Agent): ActivityKind | undefined =>
  agent.status === "failed" && agent.unread !== false
    ? "agent-failed"
    : agent.status === "waiting"
      ? "agent-waiting"
      : agent.status === "done" && agent.unread
        ? "agent-finished"
        : undefined;

// Newer work on the same task clears "finished" and "failed" too.
export function agentNeeds(agent: Agent) {
  const outcome = agentOutcome(agent);
  return agent.cleared && outcome !== "agent-waiting" ? undefined : outcome;
}

// The most urgent first.
export const prNeeds = (pr: PR): ActivityKind[] => [
  ...(pr.ci === "failed" ? (["pr-failed"] as const) : []),
  ...(pr.mine && pr.conflicts ? (["pr-conflicts"] as const) : []),
  ...(pr.review === "changes" ? (["pr-changes"] as const) : []),
  ...(pr.reviewRequestedFromMe ? (["pr-requested"] as const) : []),
];

const quietAfter = 7;

// How long a pull request of the owner has been quiet, once that is too long.
export function quietDays(pr: PR, now = Date.now()) {
  if (!pr.mine || pr.quietHidden) return;
  const days = Math.floor((now - Date.parse(pr.updatedAt ?? "")) / 86400000);
  return days >= quietAfter ? days : undefined;
}

export function prReasons(pr: PR) {
  const days = quietDays(pr);
  return [
    ...prNeeds(pr).map((need) => activityLabels[need]),
    ...(days === undefined ? [] : [`No activity for ${days} days`]),
  ];
}

// Hiding a project hides its agents, so their history goes with them.
export const visibleActivity = (activity: Activity[], agents: Agent[]) =>
  activity.filter(
    ({ item }) =>
      !item.startsWith("Agent:") ||
      agents.some((a) => item === "Agent:" + a.id),
  );

export const activityLabels: Record<ActivityKind, string> = {
  "agent-failed": "Run failed",
  "agent-waiting": "Needs input",
  "agent-finished": "Agent finished",
  "pr-failed": "CI failed",
  "pr-conflicts": "Has conflicts",
  "pr-changes": "Changes requested",
  "pr-requested": "Review requested",
  "pr-approved": "Approved",
  "pr-merged": "Merged",
  "pr-closed": "Closed",
  "task-added": "New task",
  "plan-started": "Planned agent started",
  "plan-attention": "Planned agent needs you",
};
