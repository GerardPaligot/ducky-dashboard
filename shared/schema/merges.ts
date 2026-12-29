import { z } from "zod";
import { commitId, resourceId, text } from "./basics.ts";
import { pullUrl } from "./pulls.ts";

export const mergeMethod = z.enum(["merge", "squash", "rebase"]);

export type MergeMethod = z.infer<typeof mergeMethod>;

// What the confirmation shows before a merge, read from the code service at that moment.
export const mergeOffer = z.object({
  url: pullUrl,
  number: z.number(),
  title: text,
  head: commitId,
  base: text,
  commits: z.number(),
  files: z.number(),
  // The open issues that the code service closes with the merge.
  closes: z.array(z.object({ id: text, title: text })),
  // Absent when Ducky could not read them.
  unresolved: z.number().optional(),
  // Only those that the repository allows.
  methods: z.array(mergeMethod).nonempty(),
  preferred: mergeMethod,
  // The repository asks the code service to delete the branch after a merge.
  deletesBranch: z.boolean(),
});

export type MergeOffer = z.infer<typeof mergeOffer>;

// `head` and `base` are what the confirmation showed.
export const mergeRequest = z.strictObject({
  url: pullUrl,
  head: commitId,
  base: text.min(1).max(256),
  method: mergeMethod,
  // The project on screen. Another one with the same repository can have its code on.
  projectId: resourceId.optional(),
});

export type MergeRequest = z.infer<typeof mergeRequest>;
