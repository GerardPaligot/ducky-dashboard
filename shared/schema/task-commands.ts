import { z } from "zod";
import { oneLineOf, text } from "./basics.ts";

// A task list that a command of the owner reads.

// What `/bin/sh` runs.
const command = text
  .min(1)
  .max(4000)
  .regex(/\S/)
  .regex(/^[^\0]*$/u);

// Who can write in the list. A task counts as from outside when that is "others".
export const writers = z.enum(["me", "team", "others"]);

export type Writers = z.infer<typeof writers>;

export const writerNames: Record<Writers, string> = {
  others: "Other people too",
  team: "I and my team",
  me: "Only I",
};

const chosen = {
  name: oneLineOf(100),
  list: command,
  // Marks a task as done. Its ID is `$1`.
  done: command.optional(),
  writers,
};

export const commands = z.object({
  id: z.uuid(),
  ...chosen,
  // One more after each change.
  revision: z.number(),
  // Absent only after a return to an older database. Then nothing runs.
  confirmedAt: text.optional(),
});

export type Commands = z.infer<typeof commands>;

// One task as the command printed it, with only the fields that Ducky knows. The service
// checks what it says.
export const line = z.object({
  id: text,
  title: text,
  text: text.optional(),
  state: z.enum(["open", "done"]).optional(),
  url: text.optional(),
  labels: z.array(text).optional(),
  assignee: text.optional(),
  // Absent when the command does not say it, which is not the same as none.
  blockedBy: z.array(text).optional(),
  changedAt: text.optional(),
});

export type Line = z.infer<typeof line>;

// The lines that were not understood. No reason has a part of its line.
export const skipped = z.object({
  count: z.number(),
  reasons: z.array(text),
});

export type Skipped = z.infer<typeof skipped>;

export const kept = z.object({
  // Of the commands that gave it.
  revision: z.number(),
  // Of the last run, also a failed one. It is saved before the run.
  startedAt: z.number(),
  // Of the last good run.
  readAt: z.number().optional(),
  // The last good list.
  rows: z.array(line),
  // The tasks that left the list, the latest first.
  past: z.array(line),
  skipped,
  // Why the last run failed.
  problem: text.optional(),
});

export type Kept = z.infer<typeof kept>;

const confirmed = z.literal(true);

export const tryRequest = z.strictObject({ list: command, confirmed });

export const tried = z.object({
  // The first five.
  tasks: z.array(line),
  count: z.number(),
  skipped,
});

export type Tried = z.infer<typeof tried>;

export const commandsRequest = z.strictObject({
  // Absent for a new list.
  id: z.uuid().optional(),
  // The one that the form showed.
  revision: z.number().optional(),
  ...chosen,
  confirmed,
});

export type CommandsRequest = z.infer<typeof commandsRequest>;

export const savedCommands = z.object({ id: z.uuid(), revision: z.number() });
