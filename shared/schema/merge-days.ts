import { z } from "zod";
import { commitId } from "./basics.ts";
import { taskId } from "./tasks.ts";

// The merges of each day, and why some of them had a problem. Only numbers, IDs and times.
// `shared/merge-days.ts` makes it.

const count = z.number().int().min(0);

const pullNumber = z.int().positive();

// What the owner said about a problem: the task or the pull request that repairs it.
export const causedItem = z.union([
  z.strictObject({ taskId }),
  z.strictObject({ pull: pullNumber }),
]);

export type CausedItem = z.infer<typeof causedItem>;

export const problemReason = z.discriminatedUnion("kind", [
  // Exactly one of the two: who took it back.
  z
    .object({
      kind: z.literal("reverted"),
      pull: pullNumber.optional(),
      commit: commitId.optional(),
    })
    .refine((by) => !by.pull !== !by.commit),
  // The main branch passed before this commit, and not since.
  z.object({ kind: z.literal("broke"), commit: commitId }),
  // The owner said it. `item` repairs the problem.
  z.object({ kind: z.literal("caused"), item: causedItem }),
]);

export type ProblemReason = z.infer<typeof problemReason>;

const dayMerge = z.object({
  taskId,
  at: z.iso.datetime(),
  pull: pullNumber.optional(),
  // False for an earlier merge of a task that counts on another day.
  counted: z.boolean(),
  reasons: z.array(problemReason),
});

export type DayMerge = z.infer<typeof dayMerge>;

const mergeDay = z.object({
  // On the Mac, not in UTC.
  date: z.iso.date(),
  // The period starts inside this day.
  cut: z.literal(true).optional(),
  // How much of this day Ducky was there to record.
  recorded: z.enum(["all", "part", "none"]),
  // Those with a reason first, then the latest first.
  merges: z.array(dayMerge),
});

export type MergeDay = z.infer<typeof mergeDay>;

export const mergeDays = z.object({
  days: z.array(mergeDay),
  merged: count,
  problems: count,
  // Ducky could not check every merge.
  atLeast: z.literal(true).optional(),
});

export type MergeDays = z.infer<typeof mergeDays>;
