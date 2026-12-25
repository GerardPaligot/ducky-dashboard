import { z } from "zod";
import { id, resourceId, text } from "./basics.ts";
import { instructionLimit, instructions, launchRequest } from "./launch.ts";

const globalRequest = launchRequest
  .omit({
    projectId: true,
    existingAgentId: true,
    worktreeId: true,
    prNumber: true,
    revision: true,
    comparison: true,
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
    prompt: text.min(1).max(instructionLimit.global + 1024),
  }),
  z.strictObject({ type: z.literal("stop"), id }),
  z.strictObject({ type: z.literal("open"), id: resourceId }),
]);

export type Action = z.infer<typeof action>;
