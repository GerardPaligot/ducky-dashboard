import { z } from "zod";
import { resourceId, text } from "./basics.ts";

export const mostLines = 100_000;
// Of a list.
export const mostPaths = 50;

// When a reviewer of a workflow is needed. With both conditions, both must be true.
export const rule = z
  .object({
    // Files and folders of the repository, for `matchesPath` in `shared/final.ts`. A "!"
    // in front takes files away.
    files: z
      .array(
        text
          .trim()
          .max(256)
          .regex(/^!?[^\x00-\x20/!][^\x00-\x1f]*$/u),
      )
      .min(1)
      .max(mostPaths)
      .optional(),
    // How many lines change at least, added and removed together.
    lines: z.int().min(1).max(mostLines).optional(),
  })
  .refine(({ files, lines }) => !!files || !!lines);

export type Rule = z.infer<typeof rule>;

// The rule of one reviewer in a checkout. Without one, it always reviews.
export const reviewRule = z.object({
  sourceId: resourceId,
  botId: z.uuid(),
  ...rule.shape,
});

export type ReviewRule = z.infer<typeof reviewRule>;

// A file that a pull request changes.
export const changedFile = z.object({
  path: text,
  status: z.enum(["added", "changed", "removed", "renamed"]),
  // Where it was, for a renamed one.
  previous: text.optional(),
  // Added and removed together.
  lines: z.number(),
});

export type ChangedFile = z.infer<typeof changedFile>;

// The last pull requests that were merged, the latest first.
export const mergedChanges = z.object({
  pulls: z.array(
    z.object({
      number: z.number(),
      files: z.array(changedFile),
      // Ducky could not read all its files, so every reviewer would have started.
      partial: z.literal(true).optional(),
    }),
  ),
});

export type MergedChanges = z.infer<typeof mergedChanges>;
