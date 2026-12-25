import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { nextSteps } from "./launch.ts";
import { taskId } from "./tasks.ts";

// What starts a bot. Each one is a line of `triggers` in `shared/workflows.ts`.
const triggerId = z.enum(["review", "fix"]);

export type TriggerId = z.infer<typeof triggerId>;

// The agent that wrote the code, instead of a bot.
export const author = "author";

const worker = z.union([z.literal(author), z.uuid()]);

export type Worker = z.infer<typeof worker>;

// What continues the work in a project. Like its bots, it belongs to the checkout.
export const workflow = z.strictObject({
  sourceId: resourceId,
  on: z.boolean(),
  // Ducky asks for the pull request without a click.
  openPR: z.boolean(),
  // An absent one starts nothing.
  review: z.uuid().optional(),
  fix: worker.optional(),
});

export type Workflow = z.infer<typeof workflow>;

export const stepId = z.enum(["code", "open", ...triggerId.options]);

export type StepId = z.infer<typeof stepId>;

export const runState = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("waiting"),
    // The step that it is at, or that starts next.
    step: stepId,
    note: text.optional(),
    // Nothing continues without the owner.
    you: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal("ready"),
    at: z.iso.datetime(),
    // How many findings stay open. Absent when no review was posted.
    open: z.number().optional(),
    // Somebody was asked to fix them.
    fixed: z.literal(true).optional(),
    note: text.optional(),
  }),
  z.object({
    kind: z.literal("stopped"),
    step: stepId,
    reason: text,
    // What its agents did until then needs nobody once it is dismissed.
    at: z.iso.datetime().optional(),
  }),
]);

export type RunState = z.infer<typeof runState>;

// The workflow of one task, from the start of its implementer.
export const run = z.object({
  // The request ID of the launch of its implementer.
  id: z.uuid(),
  projectId: z.uuid(),
  taskId,
  title: text,
  // The bot that writes the code.
  botId: z.uuid().optional(),
  createdAt: z.iso.datetime(),
  // The steps as the owner approved them.
  next: nextSteps,
  pull: z.object({ number: z.number(), url: text }).optional(),
  state: runState,
  // The steps whose agent ended well. It can be archived since.
  done: z.array(stepId).optional(),
  // It needs nobody any more.
  dismissed: z.literal(true).optional(),
});

export type Run = z.infer<typeof run>;

// What the page shows of it, without the prompts.
export const shownRun = run.omit({ next: true, done: true }).extend({
  steps: z.array(
    z.object({
      id: stepId,
      // Absent when no bot started the implementer.
      by: z.union([z.literal("you"), worker]).optional(),
      // The launch of the step, or its message to the author.
      requestId: z.uuid().optional(),
    }),
  ),
});

export type ShownRun = z.infer<typeof shownRun>;

export const workflowRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("save"), workflow }),
  // Ends the workflow of a task. Its agent goes on.
  z.strictObject({ type: z.literal("stop"), id: z.uuid() }),
  // Takes a finished or stopped one out of what needs the owner.
  z.strictObject({ type: z.literal("dismiss"), id: z.uuid() }),
]);

export type WorkflowRequest = z.infer<typeof workflowRequest>;

// The default branch, where new work starts in a project.
export const projectStart = z.object({ base: text });

export type ProjectStart = z.infer<typeof projectStart>;
