// How a row of `ducky do` is written: what it takes, and what it makes of it. Nothing here
// changes anything.
import { z } from "zod";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  type ShownSplit,
  type SplitRequest,
} from "../../shared/schema/splits.ts";
import {
  define,
  type Action,
  type Draft,
  type OnPage,
} from "../confirmations.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { digest } from "../roadmaps-shape.ts";
import { errorIn, type Answer } from "../route.ts";
import { startFacts } from "../start-facts.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { offIn, projectProblem } from "../../shared/state/work.ts";
import { taskIdOf } from "./common.ts";

export const wrong = (says: string) => new Refusal(409, says);

// The command sends the words of a terminal, and JSON has the value itself.
export const onOff = z.union(
  [z.boolean(), z.enum(["on", "off"]).transform((word) => word === "on")],
  { error: "This value is not allowed. Allowed: on, off." },
);

export const count = z.union([
  z.int().positive(),
  z
    .string()
    .regex(/^#?[1-9]\d{0,8}$/)
    .transform((word) => Number(word.replace("#", ""))),
]);

// A draft in short.
export type Made<Request = unknown> = Omit<Draft, "path" | "seen" | "shown"> &
  Partial<Draft["shown"]> & {
    request: Request;
    title: string;
    path?: string;
    seen?: Draft["seen"];
  };

export const madeDraft = (
  path: string,
  { lines = [], prompts, seen = {}, title, warnings = [], ...made }: Made,
): Draft => ({
  ...{ path, ...made, seen },
  shown: { title, lines, warnings, prompts },
});

// `overview` is what the page knows of every project.
export type Place = { overview: Snapshot; project: DuckyProject };

type Asked<Input> = Place & {
  ducky: Context;
  input: Input;
  id: (name: string) => string;
};

// The rows of one address. `Request` is what this address takes.
export const doing =
  <Request>(path: string) =>
  <Shape extends z.ZodRawShape>({
    input,
    make,
    needsCode = true,
    values = Object.keys(input),
    ...rest
  }: Pick<Action, "about" | "happened" | "name" | "result"> & {
    input: Shape;
    needsCode?: boolean;
    // Those that the owner can give as words. The others come as JSON.
    values?: string[];
    make(
      asked: Asked<z.infer<z.ZodObject<Shape, z.core.$strict>>>,
    ): Made<Request> | OnPage | Promise<Made<Request> | OnPage>;
  }): Action =>
    define({
      ...{ ...rest, command: "do", path, values, needsCode },
      input: z.strictObject(input) as unknown as z.ZodType<
        z.infer<z.ZodObject<Shape, z.core.$strict>>
      >,
      async draft(ducky, project, given, id) {
        const overview = await startFacts(ducky).overview();
        const made = await make({
          ...{ ducky, project, overview, input: given, id },
        });
        return "page" in made ? made : madeDraft(path, made);
      },
    });

// The one of a task, by the number of the task or by its own ID.
export function byTask<T extends { id: string; taskId?: string }>(
  all: T[],
  wanted: string,
  what: string,
): T {
  const own = all.find((one) => one.id === wanted);
  if (own) return own;
  const ids = [...new Set(all.flatMap((one) => one.taskId ?? []))];
  const found =
    ids.length &&
    taskIdOf(
      ids.map((id) => ({ id })),
      wanted,
    );
  const last = all.findLast((one) => one.taskId === found);
  if (last) return last;
  throw wrong(`This task has no ${what} now.`);
}

// The one with this ID in the project. The reason lists those that are there.
export function oneOf<T extends { id: string }>(
  all: T[],
  wanted: string | undefined,
  {
    nameOf,
    what,
    none = `This project has no ${what} now.`,
  }: { nameOf: (one: T) => string; what: string; none?: string },
): T {
  const found = wanted === undefined ? all : all.filter((a) => a.id === wanted);
  if (found.length === 1) return found[0];
  const list = all.map((one) => `${nameOf(one)} (${one.id})`).join(", ");
  throw new Refusal(404, list ? `Give the ID of one ${what}: ${list}.` : none);
}

export const ofProject = <T extends { projectId?: string }>(
  all: T[] | undefined,
  { id }: Pick<DuckyProject, "id">,
) => (all ?? []).filter((one) => one.projectId === id);

export const quoted = (text: string) => `“${text}”`;

// What nobody can start while the agents of the project are off.
export function checkOn(projectId: string | undefined, overview: Snapshot) {
  const off = offIn(projectId, overview);
  if (off) throw wrong(off);
}

// What starts an agent now.
export function checkStart({ overview, project }: Place) {
  const problem = projectProblem(project, overview);
  if (problem) throw wrong(problem);
}

export const botName = (
  { bots }: Snapshot,
  id: string | undefined,
  other: string,
) => bots?.find((b) => b.id === id)?.name ?? other;

// The body of an answer that the page reads, or its refusal.
export function bodyOf<Schema extends z.ZodType>(
  answer: Answer,
  schema: Schema,
): z.infer<Schema> {
  if (answer.status !== 200)
    throw new Refusal(
      answer.status,
      errorIn(answer) ?? "Ducky could not read what this needs.",
    );
  return schema.parse(answer.body);
}

// The task that a record keeps for its result.
export const ofTask = ({
  taskId,
}: {
  taskId?: string;
}): Record<string, string> => (taskId ? { task: taskId } : {});

// A click counts only for the version that the owner saw. The digest finds it again when its
// answer was lost.
export const ofSplit = (split: ShownSplit, request: SplitRequest) => ({
  request,
  seen: { task: split.taskId, clicked: digest(request) },
  target: "split " + split.id,
});

// For `happened`: what the record of the action says now. Anything else stays unknown.
export const doneIf = (is: unknown) => (is ? ("done" as const) : undefined);

// Whether the owner started one of these with this code, or later. Ducky starts some by itself.
export const beganIn = (
  all: { createdAt: string; auto?: true; weekly?: true }[],
  { takenAt }: Confirmation,
) =>
  doneIf(
    all.some(
      (o) => !o.auto && !o.weekly && !!takenAt && o.createdAt >= takenAt,
    ),
  );

// The work that a record is about, as in "run <id>".
export const idIn = ({ target }: Pick<Confirmation, "target">) =>
  target.split(" ")[1];
