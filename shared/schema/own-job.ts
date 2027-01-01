import { z } from "zod";
import { oneLineOf, text } from "./basics.ts";

export const ownPlace = z.enum(["task", "pull", "project"]);

export type OwnPlace = z.infer<typeof ownPlace>;

export const whenLimit = 300;

// The job of a bot of the owner. Its text is in the instructions of the bot.
export const ownJob = z.strictObject({
  // A skill of the project, which has the job instead of the instructions.
  skill: text.regex(/^(?!\.+$)[\w.-]{1,64}$/).optional(),
  // When the Chief of Staff starts it. Absent means only by click.
  when: oneLineOf(whenLimit).optional(),
  on: ownPlace,
  // Whether it can change code. Nothing else gives it more rights.
  writes: z.boolean(),
  // Whether each start of the Chief of Staff waits for the owner.
  asks: z.boolean(),
  perDay: z.int().min(1).max(50),
});

export type OwnJob = z.infer<typeof ownJob>;
