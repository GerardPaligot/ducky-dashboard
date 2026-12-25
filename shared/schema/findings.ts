import { z } from "zod";
import { resourceId, text } from "./basics.ts";

// What became of the robot comments that were sent to the author.
const sent = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["working", "uncertain"]), agentId: resourceId }),
  z.object({
    // "nothing" when the agent pushed nothing and answered nothing, and a comment
    // has no answer.
    state: z.enum(["done", "nothing"]),
    agentId: resourceId,
    resolved: z.number(),
    // Those that stay open, with and without an answer.
    answered: z.number(),
    unanswered: z.number(),
  }),
]);

export type Sent = z.infer<typeof sent>;

// The robot comments of a pull request.
export const finding = z.object({
  url: text,
  // The first comment of each unresolved thread where only robots wrote.
  open: z.array(z.number()),
  // A review is still running, so there can be more.
  reviewing: z.literal(true).optional(),
  // An agent addresses feedback or solves conflicts, and can push.
  fixing: z.literal(true).optional(),
  // The launch ID to send them with. Two devices that show the same have the same.
  requestId: z.uuid(),
  sent: sent.optional(),
});

export type Finding = z.infer<typeof finding>;
