import { z } from "zod";
import { resourceId, text } from "./basics.ts";

// The commands of the owner that Ducky refused to a bot. One for each agent and action.

export const refusal = z.object({
  agentId: resourceId,
  // The name of the command, or "other".
  action: text,
  projectId: text,
  // The launch of the agent, or of the one that started it.
  launch: text,
  taskId: text.optional(),
  botId: text.optional(),
  at: z.iso.datetime(),
  lastAt: z.iso.datetime(),
  count: z.int(),
  // How many of them the owner saw.
  seen: z.int(),
});

export type Refused = z.infer<typeof refusal>;

// The newest first.
export const refusalsAnswer = z.object({ refusals: z.array(refusal) });

export const seenRequest = z.strictObject({ agentId: resourceId });

export type SeenRequest = z.infer<typeof seenRequest>;
