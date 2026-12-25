import { z } from "zod";
import { id, resourceId, text } from "./basics.ts";

// The agent that wrote a pull request, or why it cannot fix the conflicts.
export const authorOffer = z.union([
  z.object({ id }),
  z.object({ reason: text }),
]);

export type AuthorOffer = z.infer<typeof authorOffer>;

// The latest fix of a pull request that has conflicts.
export const fix = z.object({
  url: text,
  // "remain" when the agent finished and the conflicts are still there.
  state: z.enum(["fixing", "remain"]),
  agentId: resourceId.optional(),
});

export type Fix = z.infer<typeof fix>;
