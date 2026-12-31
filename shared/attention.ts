import { mergeRefusal } from "./merge.ts";
import { type Activity, type ActivityKind } from "./schema/activity.ts";
import { type Agent } from "./schema/agents.ts";
import { type PR } from "./schema/pulls.ts";

// Reading an agent in its own tool ends "finished" and "failed".
export const agentOutcome = (agent: Agent): ActivityKind | undefined =>
  agent.status === "failed" && agent.unread !== false
    ? "agent-failed"
    : agent.status === "waiting"
      ? agent.asksInTask
        ? undefined
        : "agent-waiting"
      : agent.status === "done" && agent.unread
        ? "agent-finished"
        : undefined;

// The most urgent first.
// `handled` when a workflow takes care of its conflicts.
export const prNeeds = (pr: PR, handled = false): ActivityKind[] => [
  ...(pr.ci === "failed" ? (["pr-failed"] as const) : []),
  ...(pr.mine && pr.conflicts && !handled ? (["pr-conflicts"] as const) : []),
  ...(pr.review === "changes" ? (["pr-changes"] as const) : []),
  ...(pr.reviewRequestedFromMe ? (["pr-requested"] as const) : []),
];

export const readyLabel = "Ready to merge";

const quietAfter = 7;

// How long a pull request of the owner has been quiet, once that is too long.
export function quietDays(pr: PR, now = Date.now()) {
  if (!pr.mine || pr.quietHidden) return;
  const days = Math.floor((now - Date.parse(pr.updatedAt ?? "")) / 86400000);
  return days >= quietAfter ? days : undefined;
}

// `first` is the one to merge before it in its stack.
export function prReasons(
  pr: PR,
  first?: Pick<PR, "number">,
  handled?: boolean,
) {
  const days = quietDays(pr);
  return [
    ...prNeeds(pr, handled).map((need) => activityLabels[need]),
    ...(mergeRefusal(pr, first) ? [] : [readyLabel]),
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
  "design-ready": "Design to review",
  "main-broken": "The main branch is broken",
  "main-untested": "The main branch was not tested",
  "main-passed": "The main branch passed again",
  "task-added": "New task",
  "task-completed": "Ducky completed a task",
  "plan-started": "Planned agent started",
  "plan-attention": "Planned agent needs you",
  "project-missing": "Project needs you",
  "quota-waiting": "Work waits for a subscription",
  "result-ready": "A result needs you",
  "roadmap-attention": "A plan needs you",
  "roadmap-proposed": "Plan to approve",
  "split-attention": "A split task needs you",
  "split-proposed": "Split to approve",
  "tool-missing": "Work waits for a tool",
  "workflow-asks": "The Chief of Staff asks you",
  "workflow-merged": "Ducky merged a pull request",
  "workflow-ready": "Ready for you",
  "workflow-stopped": "Workflow stopped",
};
