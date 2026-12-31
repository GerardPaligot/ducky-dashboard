import { earlyDepth } from "../shared/early.ts";
import { needsOwner, withoutLeft } from "../shared/roadmaps.ts";
import { type Condition, type PlanState } from "../shared/schema/plans.ts";
import { type Until } from "../shared/schema/roadmaps.ts";
import { type WalkStep } from "../shared/schema/splits.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type StepCondition } from "./starts.ts";
import { type Stores } from "./storage/index.ts";
import { createBetween, type Awaited } from "./roadmaps-between.ts";
import { createWalks } from "./walks.ts";
import { type Located } from "./linked.ts";

// A step whose code is not merged yet, with the launch of its builder.
export type EarlierStep = { id: string; taskId: string; title: string };

// `commits` are the merges that the new worktree must contain, and `early` the steps whose
// code it starts from.
export type Verdict =
  PlanState | { kind: "ready"; commits?: string[]; early?: EarlierStep[] };

export const wait = (note?: string): Verdict => ({ kind: "waiting", note });
export const stop = (reason: string): Verdict => ({ kind: "stopped", reason });

export function createStepCheck(
  {
    projects,
    workflows,
    ...stores
  }: Pick<Stores, "projects" | "roadmaps" | "splits" | "workflows">,
  checkCondition: (
    condition: Condition,
    project: Located,
    catalog: Catalog,
  ) => Promise<{ verdict: Verdict }>,
) {
  const walks = createWalks(stores);
  const { awaited, whyLost } = createBetween({ ...stores, workflows });
  // Whether every step before this one is done. A step that needs the owner never stops
  // the ones that wait for it. They start once the owner solved it.
  return async function checkBefore(
    { roadmap, step }: StepCondition,
    project: Located,
    catalog: Catalog,
  ): Promise<Verdict> {
    const walk = walks.get(roadmap);
    const steps = withoutLeft(walk?.steps ?? []);
    const own = steps.find((s) => s.key === step);
    // A wait for another plan can be lost. Its plan loses the others at the same moment.
    const projectId = walk?.projectId ?? "";
    const between = (own?.afterPlans ?? []).map((wait) => ({
      ...{ wait, until: wait.until, ...awaited(projectId, wait) },
    }));
    const lost = between.filter((b) => b.kind === "lost");
    if (lost.length)
      return {
        ...{ kind: "stopped", lost: true },
        reason: whyLost(
          projectId,
          lost.map((b) => b.wait),
        ),
      };
    const after: {
      until: Until;
      before?: WalkStep;
      from?: Awaited["roadmap"];
    }[] = [
      ...between.map(({ roadmap, step, until }) => ({
        ...{ until, before: step, from: roadmap },
      })),
      ...(own?.after ?? []).map(({ step: key, until }) => ({
        ...{ until, before: steps.find((s) => s.key === key) },
      })),
    ];
    const merges: number[] = [];
    const early: EarlierStep[] = [];
    let held: Verdict | undefined;
    for (const { before, from, until } of after) {
      if (!before) return stop("A step that it waits for is not in the plan.");
      const { finished, launch, pull, state, taskId, title } = before;
      if (until === "finished" && finished) continue;
      const run = workflows.run(launch.requestId);
      // A merge has everything.
      if (until === "code" && !(state.kind === "done" && pull)) {
        const hasCommit = !!run?.local?.commit;
        // It ended without a change, so there is nothing to include.
        if (state.kind === "done" && !hasCommit) continue;
        const there = projects.assignment(launch.requestId)?.computer;
        if (needsOwner(state)) held ??= wait(`“${title}” needs you first.`);
        else if (hasCommit && there !== own?.launch.computer)
          held ??= wait(
            `The code of “${title}” is on another computer, so this step waits for its merge.`,
          );
        else if ((run?.early?.depth ?? 0) >= earlyDepth)
          held ??= wait(
            `“${title}” started early itself, so this step waits for its merge.`,
          );
        else if (hasCommit) early.push({ id: launch.requestId, taskId, title });
        else held ??= wait();
        continue;
      }
      // The owner said that this part needs no change. A plan that ended checks nothing
      // more, so a step of it without a pull request has nothing to include.
      const isFinal = walk?.split || (from && from.state.kind !== "running");
      if (isFinal && state.kind === "done" && !pull) continue;
      // The owner merges such work, or says that it is done, and nothing names its commit.
      if (until === "merged" && run?.next.local?.stays && run.local?.done)
        continue;
      if (until !== "finished" && state.kind === "done" && pull)
        merges.push(pull.number);
      else
        held ??= wait(
          needsOwner(state) ? `“${title}” needs you first.` : undefined,
        );
    }
    // Before the code service is asked, or a long plan would ask for each step that
    // waits.
    if (held) return held;
    const commits: string[] = [];
    for (const number of merges) {
      const { verdict } = await checkCondition(
        { type: "pr", number },
        project,
        catalog,
      );
      if (verdict.kind !== "ready") return verdict;
      commits.push(...(verdict.commits ?? []));
    }
    return { kind: "ready", commits, early };
  };
}

// Whether the task of a part is still the one that the owner approved.
export function createWholeCheck(
  { splits }: Pick<Stores, "splits">,
  readTask: (
    id: string,
    repository: string,
    catalog: Catalog,
  ) => Promise<Task | Verdict>,
) {
  return async (
    { roadmap, step }: StepCondition,
    { repository }: Located,
    catalog: Catalog,
  ): Promise<Verdict | undefined> => {
    const split = splits.get(roadmap);
    if (!split?.parts.some((p) => p.key === step)) return;
    const whole = await readTask(split.taskId, repository, catalog);
    if ("kind" in whole) return whole;
    if (whole.completed) return stop("Its task is completed.");
    const now = splits.get(roadmap);
    if (!now) return;
    const { digest = now.digest } = whole;
    const changed = digest === now.digest ? undefined : digest;
    if (now.state.kind === "running" && now.changed !== changed)
      splits.save({ ...now, changed, version: now.version + 1 });
    if (changed)
      return wait("The task changed. Look at it before the next part starts.");
  };
}
