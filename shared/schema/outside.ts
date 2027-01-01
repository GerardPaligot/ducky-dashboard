import { z } from "zod";
import { text } from "./basics.ts";
import { taskId } from "./tasks.ts";

// A text that somebody outside of the project can write, and what the owner confirmed of it.

// What the author is for the repository. A service translates its own words.
export const standing = z.enum(["owner", "team", "stranger", "bot", "unknown"]);

export type Standing = z.infer<typeof standing>;

// What a fresh read of one task says. "inside" for a service where no stranger can write.
export type Origin =
  | "inside"
  | {
      title: string;
      body: string;
      // "ghost" when nobody is known.
      author: string;
      standing: Standing;
      // The repository is public. Absent when unknown.
      open?: boolean;
      // Of the title and the body.
      digest: string;
      // The last change of the body.
      editedAt?: string;
      // No command of an agent reads this task, so Ducky gives its text.
      given?: true;
    };

// The last text that the owner confirmed. One for each task.
export const confirmedText = z.object({
  taskId: text,
  title: text,
  body: z.string(),
  author: text,
  digest: text,
  editedAt: text.optional(),
  confirmedAt: text,
});

export type ConfirmedText = z.infer<typeof confirmedText>;

// What the owner reads before the confirmation.
export const outsideText = z.object({
  taskId: text,
  title: text,
  body: z.string(),
  author: text,
  digest: text,
  tooLong: z.boolean(),
  state: z.enum(["unread", "changed", "confirmed"]),
  // The text that was confirmed before this one.
  before: z.object({ title: text, body: z.string() }).optional(),
});

export type OutsideText = z.infer<typeof outsideText>;

export const confirmRequest = z.strictObject({ taskId, digest: text });

export type ConfirmRequest = z.infer<typeof confirmRequest>;

// What every page knows, without a body.
export const shownOutside = z.object({
  confirmed: z.array(
    z.object({
      taskId: text,
      title: text,
      editedAt: text.optional(),
      confirmedAt: text,
    }),
  ),
  // Something wanted to start and waits for the confirmation.
  asked: z.array(
    z.object({ taskId: text, title: text, author: text, at: text }),
  ),
});

export type ShownOutside = z.infer<typeof shownOutside>;
