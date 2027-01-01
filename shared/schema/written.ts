import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { instructionLimit, instructions } from "./launch.ts";
import { taskId } from "./tasks.ts";

// A piece of work of a project without a task list. The owner writes it when an agent starts,
// and it never changes after that.

const title = text
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}\u2028\u2029]+$/u);

const goal = instructions.trim().min(1).max(instructionLimit.project);

export const writtenRequest = z.strictObject({
  id: taskId,
  projectId: z.uuid(),
  title,
  text: goal,
  // An idea to evaluate, which a project with a task list accepts too.
  idea: z.literal(true).optional(),
});

export type WrittenRequest = z.infer<typeof writtenRequest>;

export const written = writtenRequest.omit({ idea: true }).extend({
  // The main checkout of its project.
  sourceId: resourceId,
  // The task that it is a part of, for a sub task of a split. No list shows it.
  parent: taskId.optional(),
  // The task that a job of the owner is about. That one stays open. The page cannot send it.
  about: taskId.optional(),
  // The other tasks that led to it, and whether a pull request from a fork did.
  sources: z.array(taskId).optional(),
  fork: z.literal(true).optional(),
  createdAt: z.iso.datetime(),
  // When the owner or the default branch ended it.
  doneAt: z.iso.datetime().optional(),
});

export type Written = z.infer<typeof written>;

export const writtenDone = z.strictObject({ id: taskId });
