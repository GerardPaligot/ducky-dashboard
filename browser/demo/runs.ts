import { lastCheck } from "../../shared/final.ts";
import { cleanupsName, lessonsName } from "../../shared/names.ts";
import { type BlockEvent } from "../../shared/schema/blocks.ts";
import { type CheckEvent } from "../../shared/schema/checks.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { showRun } from "../../shared/workflows-runs.ts";
import { pullMerged } from "../../shared/workflows-words.ts";
import { withWorkflow } from "../../shared/state/work.ts";
import { ago } from "./data/basics.ts";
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

// What happened to its blocked agent, if it had one.
export const withBlock = (run: ShownRun, event: BlockEvent): ShownRun => ({
  ...run,
  blocks: run.blocks?.map((b, i, all) =>
    i === all.length - 1 ? { ...b, events: [...b.events, event] } : b,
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
      reason: by === "ducky" ? "Ducky merged the pull request." : pullMerged,
    },
    dismissed: true,
  }));
}

// Adds the workflow of a launch. It takes the place of the earlier ones of its task, or
// of the earlier repairs of its project, or of the earlier ones with the same rules.
export function followLaunch(data: Snapshot, launch: ApprovedLaunch): Snapshot {
  const { requestId, projectId, taskId, repair, lessons, bot } = launch;
  const { cleanup, workflow: next } = launch;
  if (!next || !(taskId || repair || lessons)) return data;
  const { saved = [], runs = [], ...rest } = data.workflows ?? {};
  const replaced = runs
    .filter((r) =>
      taskId
        ? r.taskId === taskId
        : repair
          ? r.repair && r.projectId === projectId
          : r.lessons === lessons,
    )
    .reduce((all, { id }) => withWorkflow(all, { type: "stop", id }), {
      saved,
      runs,
    });
  const run: ShownRun = showRun({
    id: requestId,
    projectId,
    taskId,
    repair,
    lessons,
    title: repair
      ? `Fix ${data.health!.find((h) => h.commit === repair)!.branch}`
      : lessons
        ? cleanup
          ? cleanupsName
          : lessonsName
        : ([...data.tasks, ...shortcuts].find((t) => t.id === taskId)?.title ??
          ""),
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
