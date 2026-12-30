import { earlyDepth } from "../shared/early.ts";
import { needsOwner, withoutLeft } from "../shared/roadmaps.ts";
import { type Condition, type PlanState } from "../shared/schema/plans.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type StepCondition } from "./starts.ts";
import { type Stores } from "./storage/index.ts";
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
    roadmaps,
    workflows,
  }: Pick<Stores, "projects" | "roadmaps" | "workflows">,
  checkCondition: (
    condition: Condition,
    project: Located,
    catalog: Catalog,
  ) => Promise<{ verdict: Verdict }>,
) {
  // Whether every step before this one is done. A step that needs the owner never stops
  // the ones that wait for it. They start once the owner solved it.
  return async function checkBefore(
    { roadmap, step }: StepCondition,
    project: Located,
    catalog: Catalog,
  ): Promise<Verdict> {
    const steps = withoutLeft(roadmaps.get(roadmap)?.steps ?? []);
    const own = steps.find((s) => s.key === step);
    const after = own?.after ?? [];
    const merges: number[] = [];
    const early: EarlierStep[] = [];
    let held: Verdict | undefined;
    for (const { step: key, until } of after) {
      const before = steps.find((s) => s.key === key);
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
