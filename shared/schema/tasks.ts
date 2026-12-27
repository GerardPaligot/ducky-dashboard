import { z } from "zod";
import { text } from "./basics.ts";
import { pr } from "./pulls.ts";

const relation = z.object({
  tasks: z.array(
    z.object({ id: text, title: text, url: text, completed: z.boolean() }),
  ),
  // How many more there are that Ducky could not read.
  unchecked: z.number(),
});

export type Relation = z.infer<typeof relation>;

export const task = z.object({
  // Absent when Ducky could not read which tasks block which.
  relations: z.object({ blockedBy: relation, blocking: relation }).optional(),
  // Absent when Ducky could not read its subtasks.
  openSubtasks: z.number().optional(),
  parentId: text.optional(),
  id: text,
  title: text,
  url: text,
  project: text.optional(),
  projects: z
    .array(
      z.object({ id: text, name: text, inherited: z.boolean().optional() }),
    )
    .optional(),
  prUrls: z.array(text).optional(),
  // Ducky could not read a linked pull request, and knows no open one.
  prsUnchecked: z.boolean().optional(),
  linkedOnly: z.boolean().optional(),
  // The GitHub login of whoever wrote the issue, unless it is the owner.
  author: text.optional(),
  due: text.optional(),
  completed: z.boolean().optional(),
  // Changes with its title and its description. Only a read of this task alone has it.
  digest: text.optional(),
  // An issue that was closed for another reason, such as "not planned".
  abandoned: z.boolean().optional(),
});

export const taskContext = z.object({
  task,
  prs: z.array(pr),
  partial: z.boolean().optional(),
});

export type TaskContext = z.infer<typeof taskContext>;

export const asanaKind = z.enum(["project", "task"]);

export type AsanaKind = z.infer<typeof asanaKind>;

export const asanaSource = z.object({ id: text, name: text, asanaKind });

export type AsanaSource = z.infer<typeof asanaSource>;

// Where a project's tasks come from. GitHub means the issues of its repository.
export const taskSource = z.discriminatedUnion("tracker", [
  z.strictObject({
    tracker: z.literal("asana"),
    kind: asanaKind,
    id: text.regex(/^\d{1,32}$/),
  }),
  z.strictObject({ tracker: z.literal("github") }),
]);

export type TaskSource = z.infer<typeof taskSource>;

// An Asana number, or "owner/repo#12" in lowercase for a GitHub issue.
export const taskId = text.regex(
  /^(?:\d{1,32}|[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}#)[a-z0-9._-]{1,100}#[1-9]\d{0,9})$/,
);

export type Task = z.infer<typeof task>;
