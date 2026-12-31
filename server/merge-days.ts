import { repositoryOf } from "../shared/links.ts";
import {
  mergeDaysOf,
  type Checked,
  type MergedWork,
  type ProblemsOf,
} from "../shared/merge-days.ts";
import {
  type MergeDays,
  type ProblemReason,
} from "../shared/schema/merge-days.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Stores } from "./storage/index.ts";

// What the chart of a project counts: its merged tasks with their exact times, or the works
// that were finished in a project without a code service.

type Stored = Pick<
  Stores,
  "aftermath" | "costs" | "results" | "workflows" | "written"
>;

// When each work of a project without a code service was finished, by its task.
export function finishedIn(
  { workflows, written }: Pick<Stores, "workflows" | "written">,
  projectId: string,
) {
  const finished = new Map<string, string>();
  const note = (taskId?: string, at?: string) => {
    if (taskId && at && at > (finished.get(taskId) ?? ""))
      finished.set(taskId, at);
  };
  for (const run of workflows.inDucky())
    if (run.projectId === projectId) note(run.taskId, run.local?.done?.at);
  for (const work of written.list())
    // A part that needed no change is no finished task.
    if (work.projectId === projectId && !work.parent)
      note(work.id, work.doneAt);
  return finished;
}

export function mergesOf(
  stores: Stored,
  { id, repository, sourceId }: DuckyProject,
  // The merged tasks, at the time when Ducky noticed it.
  noticed: { taskId: string; at: string }[],
  // The tasks of each pull request that Ducky launched something for, by its number.
  tasksOf: Map<number, Set<string>>,
) {
  const { aftermath, costs, results } = stores;
  const problems: ProblemsOf = new Map();
  const add = (key: number | string, reasons: ProblemReason[]) =>
    problems.set(key, [...(problems.get(key) ?? []), ...reasons]);
  let merged: MergedWork[];
  let checked: Checked;
  if (hasCode({ repository })) {
    const landed = aftermath.landed(repository);
    const numbersOf = new Map<string, Set<number>>();
    const link = (taskId: string, number: number) =>
      numbersOf.set(
        taskId,
        (numbersOf.get(taskId) ?? new Set<number>()).add(number),
      );
    for (const [number, ids] of tasksOf) for (const id of ids) link(id, number);
    for (const { taskId, url } of costs.links())
      if (repositoryOf(url) === repository.toLowerCase())
        link(taskId, Number(url.split("/").at(-1)));
    merged = noticed.map(({ at, taskId }) => {
      const pulls = [...(numbersOf.get(taskId) ?? [])].map((number) => ({
        ...{ number, at: landed.get(number) },
      }));
      const times = pulls.flatMap((p) => p.at ?? []).sort();
      return { taskId, at: times.at(-1) ?? at, pulls };
    });
    for (const [number, reasons] of aftermath.problems(repository))
      add(number, reasons);
    for (const { cause, item } of results.causes(sourceId))
      add(cause, [{ kind: "caused", item }]);
    const read = aftermath.state(repository);
    checked = read && {
      ...{ from: read.since, to: read.readTo, failed: read.failed },
    };
  } else {
    merged = [...finishedIn(stores, id)].map(([taskId, at]) => ({
      ...{ taskId, at, pulls: [] },
    }));
    for (const { cause, item } of results.workCauses(sourceId))
      add(cause, [{ kind: "caused", item }]);
    checked = "yours";
  }
  const times = new Map(merged.map((m) => [m.taskId, m.at]));
  return {
    // When a task was merged, or when Ducky noticed it.
    timeOf: ({ at, taskId }: { taskId: string; at: string }) =>
      times.get(taskId) ?? at,
    days: (days: number, now: number): MergeDays =>
      mergeDaysOf({
        ...{ merged, problems, checked, days, now },
        since: results.since,
      }),
  };
}
