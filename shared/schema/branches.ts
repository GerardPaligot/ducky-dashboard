import { z } from "zod";
import { resourceId, text } from "./basics.ts";

// The two names of a branch: the one on this Mac, and the one on the code service.
export const branchName = z.object({
  // The launch that wrote the code, which is also the ID of its workflow.
  launch: z.uuid(),
  sourceId: resourceId,
  repository: text,
  // Such as "ducky/<ID>-2".
  local: text,
  // The accepted name.
  remote: text.optional(),
  // It keeps the name of this Mac.
  usual: z.literal(true).optional(),
  // Only the reasons, never a refused name.
  refused: z.array(text),
  // The pull requests that are proven to be its own.
  pulls: z.array(z.number()),
  at: z.iso.datetime(),
});

export type BranchName = z.infer<typeof branchName>;

// What a bot asks for, just before its first push.
export const sentName = z.strictObject({
  name: text.min(1).max(200),
  // Only for a rule that asks for it.
  author: text.min(1).max(100).optional(),
  taskId: z.literal(true).optional(),
});

export type SentName = z.infer<typeof sentName>;

// What the page shows of it. `refused` is the last reason, only with the usual name.
export const shownName = branchName
  .pick({ launch: true, local: true, remote: true })
  .extend({ refused: text.optional() });

export type ShownName = z.infer<typeof shownName>;
