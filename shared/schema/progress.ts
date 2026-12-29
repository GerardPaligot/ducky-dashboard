import { z } from "zod";
import { id, text } from "./basics.ts";

// What the worktree of an agent has and the code service does not.
export const unpushed = z.object({
  // Files that are not committed.
  files: z.number(),
  commits: z.number(),
  branch: text.optional(),
  // Without a code service. The commits are then the ones that the default branch misses.
  alone: z.boolean().optional(),
});

export type Unpushed = z.infer<typeof unpushed>;

// What remains to do about an agent. `note` says what Ducky could not check.
export const progress = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum([
      "working",
      // The conversation of a project, whatever it does.
      "chat",
      "answer",
      // The next step of its workflow takes over.
      "followed",
      // Its answer has something that only the owner can take care of.
      "needs-you",
      "not-pushed",
      "unread",
      "unchecked",
    ]),
    note: text.optional(),
  }),
  z.object({
    kind: z.literal("pull"),
    prNumber: z.number(),
    note: text.optional(),
  }),
  // `marked` when the owner said so.
  z.object({ kind: z.literal("finished"), marked: z.boolean().optional() }),
]);

export type Progress = z.infer<typeof progress>;

export const finishedRequest = z.strictObject({
  agentId: id,
  // What the page showed, so a mark never covers later work.
  updatedAt: text.min(1).max(64),
  finished: z.boolean(),
});

export type FinishedRequest = z.infer<typeof finishedRequest>;
