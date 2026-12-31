// What the demo answers about the work. The page asks none of it, so `routes/work.ts` loads
// this file only for a request.
import { type z } from "zod";
import { forOverview, historyFor, withPaths } from "../../shared/history.ts";
import {
  needsAnswer,
  taskAnswer,
  workAnswer,
} from "../../shared/schema/state.ts";
import {
  isRefusal,
  needsAnswer as needs,
  taskAnswer as task,
  workAnswer as open,
  type Refusal as Refused,
  type Saved,
} from "../../shared/state/answers.ts";
import { type Kept } from "../../shared/state/missing.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { reports } from "./data/reports.ts";
import { Refusal } from "./route.ts";
import { view } from "./routes/projects.ts";
import { overview } from "./routes/snapshot.ts";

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

export const needsNow = (project?: string) =>
  reply(needsAnswer, needs(saved(), project));

export const workNow = (project?: string) =>
  reply(workAnswer, open(saved(), project));

export const taskNow = async (id: string, project?: string) =>
  reply(taskAnswer, await task(saved(), id, project));
