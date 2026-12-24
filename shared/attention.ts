import {
  type Activity,
  type ActivityKind,
  type Agent,
  type PR,
} from "./schema.ts";

// Reading an agent in its own tool clears "finished" and "failed".
export const agentNeeds = (agent: Agent): ActivityKind | undefined =>
  agent.status === "failed" && agent.unread !== false
    ? "agent-failed"
    : agent.status === "waiting"
      ? "agent-waiting"
      : agent.status === "done" && agent.unread
        ? "agent-finished"
        : undefined;

export const prNeeds = (pr: PR): ActivityKind[] => [
  ...(pr.ci === "failed" ? (["pr-failed"] as const) : []),
  ...(pr.review === "changes" ? (["pr-changes"] as const) : []),
  ...(pr.reviewRequestedFromMe ? (["pr-requested"] as const) : []),
];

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
  "pr-changes": "Changes requested",
  "pr-requested": "Review requested",
  "pr-approved": "Approved",
  "pr-merged": "Merged",
  "pr-closed": "Closed",
  "task-added": "New task",
  "plan-started": "Planned agent started",
  "plan-attention": "Planned agent needs you",
};
