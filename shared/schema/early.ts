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

export type EarlySend = NonNullable<Early["sends"]>[number];

// What a start gives to its launch.
export type EarlyStart = Pick<Early, "start" | "depth" | "from">;
