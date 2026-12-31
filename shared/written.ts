import { type Task } from "./schema/tasks.ts";
import { type Written } from "./schema/written.ts";

const relation = { tasks: [], unchecked: 0 };

// The work that the owner wrote, as a task for the lists and the prompts.
export const toTask = (
  work: Pick<
    Written,
    "doneAt" | "id" | "parent" | "projectId" | "sourceId" | "text" | "title"
  >,
): Task => ({
  ...{ id: work.id, title: work.title, text: work.text, url: "" },
  // Its folder is its list, and its project keeps it when that list changes.
  projects: [work.sourceId, work.projectId].map((id) => ({ id, name: "" })),
  parentId: work.parent,
  completed: !!work.doneAt,
  relations: { blockedBy: relation, blocking: relation },
  openSubtasks: 0,
  // Ducky holds it, so it is always as it is now.
  readAt: Date.now(),
});
