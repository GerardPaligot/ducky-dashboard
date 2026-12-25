import { z } from "zod";
import { resourceId, text } from "./basics.ts";

// The last decision about an agent that ended. It holds until the agent has an
// activity after `at`.
export const clearing = z.object({
  agentId: text,
  // When the owner started the newer work, or asked to show the agent again.
  at: text,
  // What the owner did. Null when the owner asked to show the agent again.
  reason: text.nullable(),
});

export type Clearing = z.infer<typeof clearing>;

export const showRequest = z.strictObject({ agentId: resourceId });

export type ShowRequest = z.infer<typeof showRequest>;
