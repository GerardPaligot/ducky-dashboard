// The steps that Ducky has no launch for: the reviewers and the final checks that never
// started, and whom the Chief of Staff left out.
import { noTurn } from "../shared/results.ts";
import { type ResultStep, type Waits } from "../shared/schema/results.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Move } from "./storage/workflows.ts";

export const none = (): Waits => ({ place: 0, ci: 0, you: 0 });

export function unstartedIn(
  runs: Run[],
  moves: Map<string, Move[]>,
  isLaunched: (requestId: string) => boolean,
): ResultStep[] {
  return runs.flatMap((run) => {
    const steps: ResultStep[] = [];
    const over = run.dismissed || run.state.kind === "stopped";
    const shared = {
      ...{ projectId: run.projectId, runId: run.id, taskId: run.taskId },
      ...{ pull: run.pull?.number, waited: none(), asked: 0 },
      readyAt:
        moves.get(run.id)?.find((m) => m.step === "review")?.at ??
        run.createdAt,
    };
    const never = over && !run.unsure?.length && noTurn;
    for (const { bot, profile: use, requestId: id } of run.next.review ?? []) {
      if (isLaunched(id)) continue;
      const skipped = run.skipped?.reasons[id];
      const reason =
        skipped ??
        (run.reviews?.[id]?.end === "failed"
          ? "Ducky could not start it."
          : never);
      if (reason)
        steps.push({
          ...{ id, use, botId: bot?.id, reason, step: "review", ...shared },
          end: skipped ? "skipped" : "unstarted",
        });
    }
    const check = run.next.final?.check;
    if (check && never && !run.checks?.some((c) => isLaunched(c.requestId)))
      steps.push({
        ...{ id: run.id + " final", use: check.profile, reason: never },
        ...{ botId: check.bot?.id, end: "unstarted", ...shared },
        step: "final",
      });
    return steps;
  });
}

// The reviewers that an answer of the Chief of Staff left out, also those that started later.
export const leftOutOf = (runs: Pick<Run, "choices">[]) =>
  new Set(
    runs.flatMap(({ choices = [] }) =>
      choices.flatMap(({ answer }) => Object.keys(answer?.left ?? {})),
    ),
  );
