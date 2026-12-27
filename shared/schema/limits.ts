import { z } from "zod";
import { resourceId } from "./basics.ts";
import { mostReviewers } from "./launch.ts";

export const mostRunning = 20;

const running = z.int().min(1).max(mostRunning);

const reviewers = z.int().min(1).max(mostReviewers);

// How many agents Ducky starts by itself at the same time. "none" is no limit.
const macLimit = z.union([running, z.literal("none")]);

// Like the workflow and the bots, these belong to the checkout.
export const projectLimits = z.object({
  sourceId: resourceId,
  // Absent when only the limit of the Mac applies.
  running: running.optional(),
  // How many bots can review one pull request.
  reviewers,
});

export type ProjectLimits = z.infer<typeof projectLimits>;

export const limits = z.object({
  running: macLimit,
  // Only the projects that the owner changed.
  projects: z.array(projectLimits),
});

export type Limits = z.infer<typeof limits>;

// One value at a time, so that two devices do not undo each other.
export const limitRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("mac"), running: macLimit }),
  z.strictObject({
    type: z.literal("project"),
    sourceId: resourceId,
    running: z.union([running, z.literal("same")]),
  }),
  z.strictObject({
    type: z.literal("reviewers"),
    sourceId: resourceId,
    reviewers,
  }),
]);

export type LimitRequest = z.infer<typeof limitRequest>;

// What a start waits for once it is ready.
export const queue = z.object({
  // Since when. The one that has waited the longest goes first.
  since: z.iso.datetime(),
  // What held it back at the last check: the switch of the planned starts, or a limit.
  // Absent when something else does, and then it holds back no other start.
  by: z.enum(["switch", "mac", "project"]).optional(),
});

export type Queue = z.infer<typeof queue>;
