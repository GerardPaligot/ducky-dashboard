import { z } from "zod";
import { commitId, resourceId } from "./basics.ts";
import { taskId } from "./tasks.ts";

// Two launches of one task with the same `id` start from the same commit.
export const comparison = z.strictObject({ id: z.uuid(), commit: commitId });

// Where both agents of a comparison start.
export const comparisonStart = z.object({
  commit: commitId,
  // False when Git could not fetch, so a newer commit may exist.
  latest: z.boolean(),
});

export type ComparisonStart = z.infer<typeof comparisonStart>;

// The result that the owner chose for a task. null removes the choice.
export const keptRequest = z.strictObject({
  taskId,
  agentId: resourceId.nullable(),
});

export type KeptRequest = z.infer<typeof keptRequest>;
