import { z } from "zod";
import { text } from "./basics.ts";

const side = z.object({
  // The URL of a pull request, or the ID of the agent on a branch that has none.
  item: text,
  // The tasks that the work is for. A pull request can have none.
  taskIds: z.array(text),
  // Its worktree has newer work than the code service, so that work was compared.
  local: z.boolean().optional(),
});

export type Side = z.infer<typeof side>;

// Two tasks in progress that Git cannot merge together, or that it could not compare.
// Two that merge are not listed.
export const overlap = z.object({
  projectId: text,
  sides: z.tuple([side, side]),
  // When they were compared.
  at: text,
  // One of the two changed since, so a new comparison is on its way.
  outdated: z.boolean(),
  result: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("compared"),
      // The files in conflict.
      files: z.array(text),
      // The files that need a program of the repository, which Ducky never runs.
      skipped: z.array(text),
    }),
    z.object({ kind: z.literal("failed"), reason: text }),
  ]),
});

export type Overlap = z.infer<typeof overlap>;

export const overlaps = z.object({
  list: z.array(overlap),
  // How many tasks of a project were not compared, because it has too many.
  leftOut: z.record(text, z.number()),
});

export type Overlaps = z.infer<typeof overlaps>;
