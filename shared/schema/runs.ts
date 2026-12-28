import { z } from "zod";
import { id, resourceId, text } from "./basics.ts";
import {
  instructionLimit,
  instructions,
  launchRequest,
  promptLimit,
} from "./launch.ts";

const globalRequest = launchRequest
  .omit({
    projectId: true,
    existingAgentId: true,
    worktreeId: true,
    prNumber: true,
    revision: true,
    comments: true,
    includeRelated: true,
  })
  .extend({ instructions: instructions.max(instructionLimit.global) });

export type GlobalRequest = z.infer<typeof globalRequest>;

export const action = z.discriminatedUnion("type", [
  globalRequest.extend({
    type: z.literal("start"),
    // The checkout whose default account the form showed.
    sourceId: resourceId.optional(),
    // The project where it starts, such as the one of a crash. A task says it itself.
    projectId: text.optional(),
    prompt: text.min(1).max(promptLimit.global),
  }),
  z.strictObject({ type: z.literal("stop"), id }),
  z.strictObject({ type: z.literal("open"), id: resourceId }),
]);

export type Action = z.infer<typeof action>;
