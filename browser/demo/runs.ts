import { checkState, lastCheck } from "../../shared/final.ts";
import {
  historyLength,
  type CheckEvent,
  type CheckHistory,
} from "../../shared/schema/checks.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { showRun } from "../../shared/workflows.ts";
import { withWorkflow } from "../lib/work.ts";
import { ago } from "./data/basics.ts";
import { earlier } from "./data/checks.ts";
import { source } from "./data/roadmaps.ts";
import { shortcuts } from "./data/tasks.ts";

export const withRun = (
  data: Snapshot,
  id: string,
  change: (run: ShownRun) => ShownRun,
): Snapshot => ({
  ...data,
  workflows: {
    ...data.workflows!,
    runs: data.workflows!.runs.map((r) => (r.id === id ? change(r) : r)),
  },
});

export const withEvent = (run: ShownRun, event: CheckEvent): ShownRun => ({
  ...run,
  checks: run.checks!.map((c, i, all) =>
    i === all.length - 1 ? { ...c, events: [...c.events, event] } : c,
  ),
});

// The workflow of a pull request ends with its merge, and its last check remembers it.
export function afterRun(
  data: Snapshot,
  url: string,
  by: "ducky" | "you",
): Snapshot {
  const run = data.workflows!.runs.find(
    (r) => r.pull?.url === url && !r.dismissed,
  );
  if (!run || !lastCheck(run)?.answer) return data;
  return withRun(data, run.id, (r) => ({
    ...withEvent(r, { kind: "merged", at: ago(0), by }),
    state: {
      ...{ kind: "stopped", step: "final", at: ago(0) },
      reason:
        by === "ducky"
          ? "Ducky merged the pull request."
          : "The pull request was merged.",
    },
    dismissed: true,
  }));
}

// The answers of the final checks in the plants, the only project with older ones.
export function checkHistory({ workflows }: Snapshot): CheckHistory {
  const answers = [
    ...workflows!.runs.flatMap(({ checks = [], id, pull, title }) =>
      pull
        ? checks
            .filter((c) => c.answer)
            .map((check) => ({ runId: id, title, pull, check }))
        : [],
    ),
    ...earlier,
  ].sort(
    (a, b) => Date.parse(b.check.answer!.at) - Date.parse(a.check.answer!.at),
  );
  const merge = answers.filter((a) => a.check.answer!.kind === "merge");
  return {
    sourceId: source.id,
    last: answers.slice(0, historyLength),
    merge: merge.length,
    agreed: merge.filter(({ check }) => {
      const state = checkState(check);
      return state.kind === "merged" && state.by === "you";
    }).length,
  };
}

// Adds the workflow of a launch. It takes the place of the earlier ones of its task.
export function followLaunch(data: Snapshot, launch: ApprovedLaunch): Snapshot {
  const { requestId, projectId, taskId, bot, workflow: next } = launch;
  if (!next || !taskId) return data;
  const { saved = [], runs = [], ...rest } = data.workflows ?? {};
  const replaced = runs
    .filter((r) => r.taskId === taskId)
    .reduce((all, { id }) => withWorkflow(all, { type: "stop", id }), {
      saved,
      runs,
    });
  const run: ShownRun = showRun({
    id: requestId,
    projectId,
    taskId,
    title:
      [...data.tasks, ...shortcuts].find((t) => t.id === taskId)?.title ?? "",
    botId: bot?.id,
    createdAt: ago(0),
    next,
    state: { kind: "waiting", step: "code" },
  });
  return {
    ...data,
    workflows: { ...rest, saved, runs: [run, ...replaced.runs] },
  };
}
