import { z } from "zod";
import { commitId, text } from "./basics.ts";
import { taskId } from "./tasks.ts";

// How a branch gets the merged code: with a merge, or with its own commits moved.
const way = z.enum(["merge", "replay"]);

export type EarlyWay = z.infer<typeof way>;

// What a task that started from code that was not merged yet knows about its start, until its
// branch has the merged code.
export const early = z.object({
  // The commit that its worktree started from.
  start: commitId,
  // 1 when nothing below it started early.
  depth: z.int().positive(),
  from: z
    .array(
      z.object({
        // The launch of the builder of the earlier step.
        id: z.uuid(),
        taskId,
        title: text,
        // The last commit of its branch at that moment.
        commit: commitId,
      }),
    )
    .min(1),
  // The messages of the update, the latest last. Each one is here before it is sent, and its
  // launch record is the proof that it was.
  sends: z
    .array(
      z.object({
        requestId: z.uuid(),
        at: z.iso.datetime(),
        by: z.enum(["author", "fixer"]),
        // The commit of the default branch that the agent gets, and the last commit of the
        // branch before it.
        onto: commitId,
        head: commitId,
        way,
        conflicts: z.array(text),
      }),
    )
    .optional(),
  // The choice of its project when it started: its pull request opens on the branch of the
  // one below. Absent: after the merge.
  opens: z.literal("stack").optional(),
  // The pull request below, once its own can open on that branch.
  stack: z
    .object({
      number: z.int().positive(),
      url: text,
      // The name of its branch on the code service.
      branch: text,
      // The last commit of this task there that Ducky knows. Absent before its first push.
      head: commitId.optional(),
      link: z
        .object({
          tries: z.int(),
          done: z.literal(true).optional(),
          failed: text.optional(),
        })
        .optional(),
      // An update of its branch there. Written before the push, and removed once the records
      // moved. `onto` is where the own commits begin then.
      push: z
        .object({
          at: z.iso.datetime(),
          ...{ from: commitId, to: commitId, onto: commitId },
          tries: z.int(),
          // Why the last try failed.
          refused: text.optional(),
        })
        .optional(),
      // A conflict was solved on this Mac, and the code service still has `head`. The push
      // waits for the same conditions as every other update.
      unsent: z.literal(true).optional(),
      // When Ducky first saw the merge below.
      mergedAt: z.iso.datetime().optional(),
      // At the last check, the one below had commits that this one misses, or this one had an
      // approval.
      behind: z.literal(true).optional(),
      approved: z.literal(true).optional(),
      // When an update removed the approval.
      approvalLost: z.iso.datetime().optional(),
    })
    .optional(),
  // The files that had a conflict with the merged code. They stay after a solution by hand,
  // which leaves nothing in `sends`.
  conflicts: z.array(text).optional(),
  // Present once the branch has the merged code. `onto` is where it meets the default branch,
  // which can have newer commits. Only for "pull" it is the latest commit.
  end: z
    .object({
      at: z.iso.datetime(),
      onto: commitId,
      commit: commitId,
      // "pull" when the owner had opened a pull request by hand.
      way: z.enum([...way.options, "pull"]),
      conflicts: z.array(text),
    })
    .optional(),
});

export type Early = z.infer<typeof early>;

export type Stack = NonNullable<Early["stack"]>;

export type EarlySend = NonNullable<Early["sends"]>[number];

// What a start gives to its launch.
export type EarlyStart = Pick<Early, "start" | "depth" | "from" | "opens">;
