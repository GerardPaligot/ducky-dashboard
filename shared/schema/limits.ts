import { z } from "zod";
import { computerId } from "../places.ts";
import { accountId } from "./accounts.ts";
import { resourceId, text } from "./basics.ts";
import { skillProblem } from "./harness.ts";
import { mostReviewers } from "./launch.ts";
import { toolRef } from "./tools.ts";
import { accountRef, quotaLimit } from "./quotas.ts";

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
  // From which percentage of its subscription an account holds back what Ducky starts by
  // itself. It is 90 until the owner changes it.
  account: quotaLimit.default(90),
  // Only the projects that the owner changed.
  projects: z.array(projectLimits),
  // The same for the other computers. One that is not here has the first limit.
  // Absent until the owner changes one.
  computers: z
    .array(z.object({ id: computerId, running: macLimit }))
    .optional(),
});

export type Limits = z.infer<typeof limits>;

// One value at a time, so that two devices do not undo each other.
export const limitRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("mac"), running: macLimit }),
  z.strictObject({
    type: z.literal("computer"),
    id: computerId,
    running: macLimit,
  }),
  z.strictObject({ type: z.literal("account"), account: quotaLimit }),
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

// A skill that a start needs, and why it cannot have it now.
export const missingPlugin = z.object({
  ...{ name: text, skill: text, why: skillProblem },
  // The account of the start. Its tool has it, but not the plugin.
  account: accountId.optional(),
});

export type MissingPlugin = z.infer<typeof missingPlugin>;

// What a start waits for once it is ready.
export const queue = z.object({
  // Since when. The one that has waited the longest goes first.
  since: z.iso.datetime(),
  // What held it back at the last check: the switch of the planned starts, or a limit.
  // Absent when something else does, and then it holds back no other start.
  by: z.enum(["switch", "mac", "project"]).optional(),
  // The account that is almost used, when that held it back. Then `by` is absent, because
  // the starts with another account go on. An older release drops this field.
  account: accountRef
    .extend({
      until: z.iso.datetime().optional(),
      // The model of the start that waits, because a limit can be about some models only.
      model: text.optional(),
    })
    .optional(),
  // The tool that is missing, when that held it back. `by` is then absent too, and an older
  // release drops this field.
  tool: toolRef
    .extend({
      computer: computerId.optional(),
      // The account of this Mac that is missing there, when that is the reason.
      account: accountId.optional(),
      // The bot that it is of, for its name in the reason.
      bot: z.uuid().optional(),
      // The plugin of the harness that is missing, when that is the reason. An older release
      // drops this field.
      plugin: missingPlugin.optional(),
    })
    .optional(),
  // The computer that does not answer, when that held it back. `by` is then absent.
  computer: computerId.optional(),
  // The other computer whose limit is reached. `by` is then "mac".
  full: computerId.optional(),
});

export type Queue = z.infer<typeof queue>;
