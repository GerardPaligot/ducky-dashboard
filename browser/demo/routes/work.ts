import { type z } from "zod";
import { forOverview, historyFor, withPaths } from "../../../shared/history.ts";
import {
  needsAnswer,
  taskAnswer,
  workAnswer,
} from "../../../shared/schema/state.ts";
import {
  isRefusal,
  needsAnswer as needs,
  taskAnswer as task,
  workAnswer as open,
  type Refusal as Refused,
  type Saved,
} from "../../../shared/state/answers.ts";
import { type Kept } from "../../../shared/state/missing.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { taskFromPath } from "../../../shared/tasks.ts";
import { reports } from "../data/reports.ts";
import { Refusal, type Route } from "../route.ts";
import { view } from "./projects.ts";
import { overview } from "./snapshot.ts";

const kept = (data: Snapshot): Kept => ({
  data: withPaths(forOverview(data)),
  last: { at: Date.now(), behind: false, failing: false },
});

function saved(): Saved {
  const whole = overview();
  return {
    overview: kept(whole),
    project(id) {
      const project = whole.projects?.find((p) => p.id === id);
      return project && kept(view(project));
    },
    history: (taskId) =>
      historyFor(taskId, {
        runs: whole.workflows?.runs ?? [],
        designs: whole.designs ?? [],
        assignments: whole.assignments ?? [],
        projects: whole.projects ?? [],
      }),
    reports: (runId) => reports.get(runId) ?? [],
  };
}

function reply<T extends object>(schema: z.ZodType<T>, found: T | Refused) {
  if (!isRefusal(found)) return schema.parse(found);
  throw new Refusal(found.status, found.error, { projects: found.projects });
}

const projectIn = (query: URLSearchParams) => query.get("project") ?? undefined;

export const work: Route[] = [
  {
    method: "GET",
    path: "/api/needs",
    answer: ({ query }) => reply(needsAnswer, needs(saved(), projectIn(query))),
  },
  {
    method: "GET",
    path: "/api/work",
    answer: ({ query }) => reply(workAnswer, open(saved(), projectIn(query))),
  },
  {
    method: "GET",
    path: "/api/work/:task",
    async answer({ params, query }) {
      const id = taskFromPath(params.task);
      if (!id) throw new Refusal(404, "This is not the ID of a task.");
      return reply(taskAnswer, await task(saved(), id, projectIn(query)));
    },
  },
];
