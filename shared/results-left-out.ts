// Whether the Chief of Staff was right to leave out a reviewer. A bug that it missed shows
// only when somebody starts that reviewer later.
import { isIn, spanOf, type ResultDays } from "./results.ts";
import { type Results, type ResultStep } from "./schema/results.ts";

export type LeftOut = {
  left: ResultStep[];
  // Those of them that started after all, and those of these that found a bug.
  late: ResultStep[];
  bugs: ResultStep[];
};

export function leftOutIn(
  { findings, steps }: Pick<Results, "findings" | "steps">,
  {
    botId,
    days = 30,
    now = Date.now(),
    projectId,
  }: { botId: string; days?: ResultDays; now?: number; projectId?: string },
): LeftOut {
  const left = steps.filter(
    (s) =>
      s.leftOut &&
      s.botId === botId &&
      (!projectId || s.projectId === projectId) &&
      isIn(spanOf(days, now), s.startedAt ?? s.readyAt),
  );
  const late = left.filter((s) => s.startedAt);
  // What somebody judged counts more than what its bot said.
  const found = new Set(
    findings
      .filter((f) => (f.importance ?? f.kind) === "bug")
      .map((f) => f.stepId),
  );
  return { left, late, bugs: late.filter((s) => found.has(s.id)) };
}
