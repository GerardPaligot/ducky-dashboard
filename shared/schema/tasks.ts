import { z } from "zod";
import { everyTasks } from "../../services/index.ts";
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
  labels: z.array(text).optional(),
  assignee: text.optional(),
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
  // The account of whoever wrote it, unless it is the owner.
  author: text.optional(),
  // Somebody outside of the project wrote it. Only for the label: a start reads it again.
  outside: z.object({ editedAt: text.optional() }).optional(),
  due: text.optional(),
  completed: z.boolean().optional(),
  // Its goal, for work that the owner wrote in Ducky.
  text: text.optional(),
  // Changes with its title and its description. Only a read of this task alone has it.
  digest: text.optional(),
  // Its success criteria, in their order. Only a read of this task alone has them, and only
  // when its text has a list of them.
  criteria: z.array(text).optional(),
  // One that was closed for another reason, such as "not planned".
  abandoned: z.boolean().optional(),
  // When the read that gave it started. Milliseconds, clock of the server.
  readAt: z.number().optional(),
  // When the service says that it changed last.
  changedAt: text.optional(),
});

export const taskContext = z.object({
  task,
  prs: z.array(pr),
  partial: z.boolean().optional(),
});

export type TaskContext = z.infer<typeof taskContext>;

// A list that the owner can choose, as a search finds it. The service says what its kinds are.
export const foundList = z.object({ id: text, name: text, kind: text });

export type FoundList = z.infer<typeof foundList>;

// Where a project's tasks come from. The service checks what its lists need.
export interface TaskSource {
  tracker: string;
  kind?: string;
  id?: string;
}

export const taskSource: z.ZodType<TaskSource> = z
  .strictObject({ tracker: text, kind: text.optional(), id: text.optional() })
  .refine((source) =>
    everyTasks().some(
      (s) => s.tracker === source.tracker && s.source.safeParse(source).success,
    ),
  );

// The ID of a task in one of the services.
export const taskId = text.refine((id) =>
  everyTasks().some((s) => s.owns(id) && s.isId(id)),
);

export type Task = z.infer<typeof task>;
