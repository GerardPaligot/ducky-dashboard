import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { words } from "./checks.ts";

// What a bot understood of a task before it writes code, in its own words. Ducky only shows
// it: it proves nothing, and no other agent gets it.

export const goalLimit = 200;

const sentence = text
  .trim()
  .min(1)
  .max(goalLimit)
  .regex(/^[^\0]*$/u);

const said = {
  // What will be different for the person who uses the result.
  goal: sentence,
  // What somebody could expect, and that the bot will not do.
  excluded: sentence,
  // How the bot checks that the goal is reached.
  check: sentence,
};

// What a bot sends to Ducky with the key of its task.
export const goalAnswer = z.strictObject({
  answer: z.literal("goal"),
  ...said,
});

export type GoalAnswer = z.infer<typeof goalAnswer>;

export const goal = z.object({ at: z.iso.datetime(), ...said });

export type Goal = z.infer<typeof goal>;

// What the owner wrote with "Not what I meant".
const correction = z.object({
  at: z.iso.datetime(),
  text,
  // Why the bot does not have it yet.
  waits: text.optional(),
  // When the bot got it.
  given: z.iso.datetime().optional(),
  // Why the bot never got it.
  failed: text.optional(),
});

export const shownGoal = z.object({
  // The launch of the bot.
  id: z.uuid(),
  projectId: z.uuid(),
  taskId: resourceId,
  // The last one counts.
  goals: z.array(goal).min(1),
  corrections: z.array(correction),
  // The bot can still get a correction before the next step of its task.
  open: z.boolean(),
});

export type ShownGoal = z.infer<typeof shownGoal>;

// `at` is the time of the goal that the owner read.
export const goalRequest = z.strictObject({
  id: z.uuid(),
  at: z.iso.datetime(),
  text: words,
});

export type GoalRequest = z.infer<typeof goalRequest>;
