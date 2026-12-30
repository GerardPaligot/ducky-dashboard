import { z } from "zod";
import { text } from "./basics.ts";
import { changedFile } from "./rules.ts";

// Who chooses the reviewers of a task: nobody, so that all of them start, or the Chief of
// Staff.
export const chooser = z.enum(["all", "lead"]);

export type Chooser = z.infer<typeof chooser>;

// One question to the Chief of Staff, about the reviewers that one commit needs.
export const reviewerChoice = z.object({
  // Also the request ID of the message.
  id: z.uuid(),
  at: z.iso.datetime(),
  // When the time for the answer began, for a message that did not start.
  since: z.iso.datetime().optional(),
  commit: text,
  // Every changed file of the commit. Absent when the list was missing or incomplete, and
  // never empty then, because the rules would skip a reviewer.
  files: z.array(changedFile).optional(),
  // The request IDs of the reviewers.
  about: z.array(z.uuid()),
  // Who is not needed, and why.
  answer: z
    .object({ at: z.iso.datetime(), left: z.record(z.uuid(), text) })
    .optional(),
  // Why all of `about` start.
  failed: text.optional(),
});

export type ReviewerChoice = z.infer<typeof reviewerChoice>;

const reason = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\r\n]*$/);

// What the Chief of Staff sends to Ducky, once.
export const choiceAnswer = z.strictObject({
  reviewers: z
    .array(
      z.discriminatedUnion("needed", [
        z.strictObject({ id: text, needed: z.literal(true) }),
        z.strictObject({ id: text, needed: z.literal(false), reason }),
      ]),
    )
    .max(50),
});

export type ChoiceAnswer = z.infer<typeof choiceAnswer>;
