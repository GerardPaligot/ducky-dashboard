import { z } from "zod";
import { text } from "./basics.ts";

export const activityKind = z.enum([
  "agent-failed",
  "agent-waiting",
  "agent-finished",
  "pr-failed",
  "pr-conflicts",
  "pr-changes",
  "pr-requested",
  "pr-approved",
  "pr-merged",
  "pr-closed",
  "design-ready",
  "main-broken",
  "main-untested",
  "main-passed",
  "task-added",
  "task-completed",
  "plan-started",
  "plan-attention",
  "project-missing",
  "quota-waiting",
  "result-ready",
  "roadmap-attention",
  "roadmap-proposed",
  "split-attention",
  "split-proposed",
  "tool-missing",
  "workflow-asks",
  "workflow-merged",
  "workflow-ready",
  "workflow-stopped",
]);

export type ActivityKind = z.infer<typeof activityKind>;

// Something that changed between two refreshes. `item` is the key of its card.
export const activity = z.object({
  id: z.number(),
  at: z.iso.datetime(),
  kind: activityKind,
  item: text,
  title: text,
  url: text.optional(),
  // Why, for a merge that nobody confirmed.
  detail: text.optional(),
});

export type Activity = z.infer<typeof activity>;
