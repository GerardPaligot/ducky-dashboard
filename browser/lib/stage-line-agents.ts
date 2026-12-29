import {
  needsOwner,
  progressLabel,
  progressOf,
} from "../../shared/progress.ts";
import { planSummary } from "./planned.ts";
import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { byProgress } from "./work.ts";

export function agentsLine({
  agents,
  missing,
  overview,
  plans,
}: Subject): Said {
  if (!agents.length && !missing.length && !plans.length) return;
  const { left, finished } = byProgress(agents);
  const names = [
    ...left.map(progressLabel),
    ...missing.map((a) =>
      a.status === "failed"
        ? "Did not start"
        : a.status === "pending"
          ? "Starting"
          : a.status === "started"
            ? "Unavailable"
            : "Unconfirmed",
    ),
    ...plans.map((p) => planSummary(p, overview).label),
    ...finished.map(() => "Finished"),
  ];
  return {
    result: [...new Set(names)]
      .map((name) => {
        const count = names.filter((n) => n === name).length;
        return count > 1 ? `${name} (${count})` : name;
      })
      .join(" · "),
    tone: missing.some((a) => a.status === "failed")
      ? "failed"
      : left.some(needsOwner) ||
          missing.some((a) => a.status === "uncertain") ||
          plans.some((p) => p.state.kind !== "waiting")
        ? "waiting"
        : left.some((a) => progressOf(a).kind === "working")
          ? "running"
          : undefined,
  };
}
