import { z } from "zod";
import { codeServices } from "../../services/index.ts";
import { text } from "./basics.ts";

const ci = z.enum(["pending", "passed", "failed", "unknown"]);

export const pr = z.object({
  headRefOid: text.optional(),
  baseRefName: text.optional(),
  // The commit of its base branch. Absent when Ducky could not read it.
  baseRefOid: text.optional(),
  // Its base is the default branch. Absent when Ducky could not read it.
  intoDefault: z.boolean().optional(),
  number: z.number(),
  title: text,
  url: text,
  // The name on this Mac, when Ducky knows it.
  branch: text,
  // The name on the code service, only when it differs.
  remote: text.optional(),
  taskId: text.optional(),
  taskIds: z.array(text).optional(),
  isCrossRepository: z.boolean().optional(),
  // Absent when no check counts: none exists, or all were skipped or neutral.
  ci: ci.optional(),
  checks: z.array(z.object({ name: text, status: ci })).optional(),
  review: z.enum(["approved", "requested", "changes", "pending", "unknown"]),
  // Somebody approved it, also when a new request for a review hides that. Absent when Ducky
  // could not read it.
  approved: z.boolean().optional(),
  reviewRequestedFromMe: z.boolean().optional(),
  draft: z.boolean().optional(),
  updatedAt: text.optional(),
  // The owner wrote it. Absent when Ducky could not read who the owner is.
  mine: z.boolean().optional(),
  // Absent when the code service has never said.
  conflicts: z.boolean().optional(),
  // The code service has not decided, so `conflicts` is its last known answer.
  conflictsUnsure: z.boolean().optional(),
  // Whether the code service allows a merge now. "queue" when the base branch has a merge
  // queue, "leftover" when it was only made for a change that is merged. Absent when
  // Ducky never read it.
  mergeState: z
    .enum([
      "allowed",
      "approval",
      "blocked",
      "behind",
      "leftover",
      "queue",
      "unknown",
    ])
    .optional(),
  // When the read that gave it started. Milliseconds, clock of the server.
  readAt: z.number().optional(),
  // The owner hid "No activity", and nothing has changed since.
  quietHidden: z.boolean().optional(),
  // Review threads from anyone. Absent when Ducky could not read them.
  unresolved: z.number().optional(),
});

export const pullUrl = text
  .max(2048)
  .refine((url) => codeServices().some(({ pull }) => pull.isUrl(url)));

export const quietRequest = z.strictObject({
  url: pullUrl,
  updatedAt: z.iso.datetime(),
});

export type PR = z.infer<typeof pr>;

export type CI = z.infer<typeof ci>;
