import { type z } from "zod";
import {
  needsAnswer,
  taskAnswer,
  workAnswer,
} from "../../shared/schema/state.ts";
import { isRefusal, type Refusal } from "../../shared/state/answers.ts";
import { taskFromPath } from "../../shared/tasks.ts";
import { ok, refuse, type Answer, type Routes } from "../route.ts";
import { readState } from "../state.ts";

// Only what the schema has goes out.
function reply<T extends object>(schema: z.ZodType<T>, found: T | Refusal) {
  if (!isRefusal(found)) return ok(schema.parse(found));
  const { status, ...body } = found;
  return { status, body } satisfies Answer;
}

const projectIn = (query: URLSearchParams) => query.get("project") ?? undefined;

// What needs the owner and where each task is, as the page says it.
export const work: Routes = (ducky) => {
  const state = readState(ducky);
  return [
    {
      method: "GET",
      path: "/api/needs",
      answer: ({ query }) => reply(needsAnswer, state.needs(projectIn(query))),
    },
    {
      method: "GET",
      path: "/api/work",
      answer: ({ query }) => reply(workAnswer, state.work(projectIn(query))),
    },
    {
      method: "GET",
      path: "/api/work/:task",
      async answer({ params, query }) {
        const id = taskFromPath(params.task);
        return id
          ? reply(taskAnswer, await state.task(id, projectIn(query)))
          : refuse(404, "This is not the ID of a task.");
      },
    },
  ];
};
