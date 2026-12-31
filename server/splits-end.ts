// The end of a split: its task is done only when the check, and the owner where they decide,
// say so about the merged work.
import { isOver as hasEnded, resultOf } from "../shared/completions.ts";
import { isOver } from "../shared/roadmaps.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type Split } from "../shared/schema/splits.ts";
import { uncovered } from "../shared/splits.ts";
import { hasCode } from "../shared/tasks.ts";
import { now } from "./splits-prepare.ts";
import { type Stores } from "./storage/index.ts";

const usesPulls = (
  { projects }: Pick<Stores, "projects">,
  { projectId }: Pick<Split, "projectId">,
) => projects.list().some((p) => p.id === projectId && hasCode(p));

// Only the numbers, because a title would then be on the page of the task.
function resultFor({ parts }: Pick<Split, "parts">, hasPulls: boolean) {
  const done = parts.filter((p) => p.state.kind === "done");
  if (!hasPulls) return `The ${done.length} sub tasks are done.`;
  const pulls = done.flatMap((p) => (p.pull ? ["#" + p.pull.number] : []));
  const unchanged = done.length - pulls.length;
  return [
    pulls.length && `Done in ${pulls.join(", ")}.`,
    unchanged &&
      (unchanged === 1
        ? "One part needed no change."
        : `${unchanged} parts needed no change.`),
  ]
    .filter(Boolean)
    .join(" ");
}

export function createSplitEnd({
  completions,
  projects,
  splits,
}: Pick<Stores, "completions" | "projects" | "splits">) {
  const over = (split: Split, how: "done" | "stopped") =>
    splits.save({
      ...{ ...split, version: split.version + 1 },
      state: { kind: "over", at: now(), how },
    });

  // Each write is looked for before it is done, so a restart does nothing twice.
  function advance(id: string) {
    const split = splits.get(id);
    const launch = split?.propose?.launch;
    if (!split || !launch) return;
    const { kind } = split.state;
    if (kind !== "running" && kind !== "ending") return;
    if (kind === "running") {
      if (!split.parts.every((p) => isOver(p.state))) return;
      // The owner left out every part, so the task stays open.
      if (!split.parts.some((p) => p.state.kind === "done"))
        return over(split, "stopped");
    }
    const { projectId, taskId, title } = split;
    const ending = launch.requestId;
    completions.add({
      ...{ id: ending, projectId, taskId, title, createdAt: now() },
      events: [],
    });
    const value = completions.get(ending)!;
    if (!value.events.length)
      completions.note(ending, value, {
        ...{
          kind: "finished",
          at: now(),
          result: resultFor(split, usesPulls({ projects }, split)),
        },
      });
    if (kind === "running")
      return splits.save({
        ...{ ...split, version: split.version + 1 },
        state: { kind: "ending", at: now() },
      });
    if (hasEnded(value)) over(split, "done");
  }

  return { advance };
}

// The split whose end this completion decides.
export const endedSplit = (
  { splits }: Pick<Stores, "splits">,
  completion: string,
) => splits.list().find((s) => s.propose?.launch.requestId === completion);

// What the check has to know, beside the task and the result.
export function describeEnd(
  { completions, projects }: Pick<Stores, "completions" | "projects">,
  split: Split,
) {
  const { criteria, goal, parts } = split;
  const hasPulls = usesPulls({ projects }, split);
  const results = (value?: Completion) => value && resultOf(value)?.result;
  return {
    what:
      "This task was split into sub tasks. Compare the merged work with all the criteria. " +
      (hasPulls
        ? "Run `git fetch origin`, then read the default branch of `origin`, and not only this worktree."
        : "Read the default branch, and not only this worktree."),
    goal,
    criteria,
    parts: parts
      .filter((p) => p.state.kind === "done")
      .map(({ criteria, launch, pull, title }) => ({
        title,
        covers: [...new Set(criteria.flatMap((c) => c.covers))],
        pullRequest: pull?.url,
        noChange:
          pull || !hasPulls
            ? undefined
            : (results(completions.get(launch.requestId)) ??
              "It needed no change."),
      })),
    leftOut: uncovered(split).map(({ n, text }) => ({
      n,
      text,
      note: "The owner left it out, so it is not missing work.",
    })),
  };
}
