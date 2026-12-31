import { z } from "zod";
import { text } from "./basics.ts";
import { taskId } from "./tasks.ts";

// The end of the work on a task whose list the owner reads with a command: another command
// marks it as done there, once.

const at = z.iso.datetime();

export const taskEndState = z.discriminatedUnion("kind", [
  // It waits. The note says why.
  z.object({ kind: z.literal("wanted"), note: text.optional() }),
  // Saved before the command starts.
  z.object({ kind: z.literal("running"), at }),
  z.object({
    ...{ kind: z.literal("done"), at },
    by: z.enum(["ducky", "you", "list"]),
  }),
  // The list does not have the task any more.
  z.object({ kind: z.literal("gone"), at }),
  z.object({ kind: z.literal("failed"), at, reason: text }),
  // Nobody knows if it worked.
  z.object({ kind: z.literal("unknown"), at, reason: text }),
  // There is no command, so the owner closes the task.
  z.object({ kind: z.literal("yours"), at }),
]);

export type TaskEndState = z.infer<typeof taskEndState>;

export const taskEnd = z.object({
  // The workflow or the result that ended. A new one for a click.
  id: z.uuid(),
  taskId,
  projectId: z.uuid(),
  title: text,
  createdAt: at,
  url: text.optional(),
  // One more at each start of the command.
  tries: z.number(),
  // Of the command that ran.
  revision: z.number().optional(),
  state: taskEndState,
});

export type TaskEnd = z.infer<typeof taskEnd>;

// What the pages get: only the ends that are not over.
export const shownTaskEnd = taskEnd.omit({ revision: true });

export type ShownTaskEnd = z.infer<typeof shownTaskEnd>;

export const taskEndRequest = z.discriminatedUnion("type", [
  // `tries` is what the owner saw, so that a click never answers a newer try.
  z.strictObject({
    type: z.enum(["try", "closed"]),
    id: z.uuid(),
    tries: z.number(),
  }),
  z.strictObject({
    ...{ type: z.literal("mark"), projectId: z.uuid(), taskId },
  }),
]);

export type TaskEndRequest = z.infer<typeof taskEndRequest>;
