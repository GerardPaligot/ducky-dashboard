// What the owner named in a command, and what several actions say about it. Nothing here
// changes anything.
import { whereName } from "../../shared/state/computers.ts";
import { type ComputerId } from "../../shared/places.ts";
import { text } from "../../shared/schema/basics.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames, type ToolRef } from "../../shared/schema/tools.ts";
import { taskFromPath, taskName } from "../../shared/tasks.ts";
import { toolName } from "../../shared/tool-names.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { errorIn } from "../route.ts";

// The number of a task, or its whole ID.
export const taskRef = text.min(1).max(300);

export const message = text.trim().min(1).max(20_000);

const isNumber = (value: string) => /^#?\d+$/.test(value);

// The ID of a task of the project. A number counts for the tasks that the project lists.
export function taskIdOf(tasks: Pick<Task, "id">[], wanted: string) {
  if (!isNumber(wanted)) {
    const id = taskFromPath(encodeURIComponent(wanted));
    if (id) return id;
    throw new Refusal(
      404,
      "This is not the number or the ID of a task. ducky tasks lists them.",
    );
  }
  const number = wanted.replace("#", "");
  // An ID can have its repository before the number.
  const found = tasks.filter(
    ({ id }) => id === number || id.endsWith("#" + number),
  );
  if (found.length === 1) return found[0].id;
  throw new Refusal(
    404,
    found.length
      ? "Several tasks have this number, so give the whole ID of one."
      : "No open task of this project has this number. ducky tasks lists them.",
  );
}

// The same from what Ducky knows now, without a read of a service.
export async function findTask(
  ducky: Context,
  project: Pick<DuckyProject, "id">,
  wanted: string,
) {
  if (!isNumber(wanted)) return taskIdOf([], wanted);
  const shown = await ducky.projectView(project.id).recent();
  if ("status" in shown)
    throw new Refusal(
      502,
      errorIn(shown) ?? "Ducky could not read this project.",
    );
  return taskIdOf(shown.tasks, wanted);
}

export const taskTitle = ({ id, title }: Pick<Task, "id" | "title">) =>
  `${taskName(id)} ${title}`;

// The only one with this name or ID. The reason names the others, so the owner can choose.
export function named<T extends { id: string; name: string }>(
  all: T[],
  wanted: string,
  what: string,
): T {
  const is = (value: string) => value.toLowerCase() === wanted.toLowerCase();
  const found = all.filter(({ id, name }) => is(id) || is(name));
  if (found.length === 1) return found[0];
  const list = (found.length ? found : all).map(({ id, name }) =>
    found.length ? `${name} (${id})` : name,
  );
  throw new Refusal(
    404,
    found.length
      ? `Several have the name ${wanted}, so give the ID: ${list.join(", ")}.`
      : list.length
        ? `There is no ${what} with the name ${wanted} here. Choose one of these: ${list.join(", ")}.`
        : `There is no ${what} here.`,
  );
}

// One line about what runs an agent.
export const setupLine = (
  ref: ToolRef & { model?: string; reasoning?: string },
  { account, model }: { account?: string; model?: string } = {},
) =>
  [
    ...[orchestratorNames[ref.orchestrator], toolName(ref), account],
    model ?? ref.model ?? "Default model",
    ref.reasoning ?? "Default reasoning",
  ]
    .filter(Boolean)
    .join(" · ");

export const computerLine = (data: Snapshot, computer?: ComputerId) =>
  `Computer: ${whereName(data, computer)}`;
