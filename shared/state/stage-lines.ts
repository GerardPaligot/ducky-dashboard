import { type LineId } from "../../browser/lib/navigation.ts";
import { agentsLine } from "./stage-line-agents.ts";
import { commentsLine } from "./stage-line-comments.ts";
import { costsLine } from "./stage-line-costs.ts";
import { decisionsLine } from "./stage-line-decisions.ts";
import { designLine } from "./stage-line-design.ts";
import { historyLine } from "./stage-line-history.ts";
import { overlapsLine } from "./stage-line-overlaps.ts";
import { planLine } from "./stage-line-plan.ts";
import { proofLine } from "./stage-line-proof.ts";
import { pullsLine } from "./stage-line-pulls.ts";
import { reportsLine } from "./stage-line-reports.ts";
import { screensLine } from "./stage-line-screens.ts";
import { stepsLine } from "./stage-line-steps.ts";
import { tasksLine } from "./stage-line-tasks.ts";
import { type Line, type Said } from "./stage-line.ts";
import { type Now } from "./stage-now.ts";
import { type Part, type PartId } from "./stage-path.ts";
import { type Subject } from "./stage-subject.ts";

// What matters first at each part.
const order: Record<
  Exclude<PartId, "ended" | "work" | "evaluation" | "completed">,
  LineId[]
> = {
  code: [
    ...([
      "decisions",
      "proof",
      "reports",
      "design",
      "agents",
      "steps",
      "plan",
      "tasks",
    ] as const),
    ...(["overlaps", "pulls", "comments", "screens"] as const),
    ...(["costs", "history"] as const),
  ],
  pull: [
    ...([
      "decisions",
      "proof",
      "reports",
      "pulls",
      "overlaps",
      "comments",
      "agents",
    ] as const),
    ...(["steps", "plan", "screens", "design", "tasks"] as const),
    ...(["costs", "history"] as const),
  ],
  review: [
    ...([
      "comments",
      "decisions",
      "proof",
      "reports",
      "pulls",
      "steps",
      "agents",
    ] as const),
    ...(["plan", "screens", "overlaps", "design", "tasks"] as const),
    ...(["costs", "history"] as const),
  ],
  final: [
    ...([
      "decisions",
      "proof",
      "reports",
      "comments",
      "screens",
      "pulls",
      "overlaps",
    ] as const),
    ...(["steps", "agents", "plan", "tasks", "design"] as const),
    ...(["costs", "history"] as const),
  ],
  merged: [
    ...([
      "costs",
      "decisions",
      "proof",
      "reports",
      "screens",
      "tasks",
      "comments",
    ] as const),
    ...(["pulls", "steps", "agents", "plan", "overlaps"] as const),
    ...(["design", "history"] as const),
  ],
};

// Only the lines that have something to say, in the order of the stage.
export function linesOf(
  subject: Subject,
  now: Now,
  path: Part[] | undefined,
  unsent: boolean,
): Line[] {
  // The card says all of it.
  const plans = subject.plans.filter(
    (p) => now.kind !== "plan" || p.id !== now.plan.id,
  );
  const said: Record<LineId, Said> = {
    design: designLine(subject),
    decisions: decisionsLine(subject, unsent),
    proof: proofLine(subject),
    reports: reportsLine(subject),
    comments: commentsLine(subject),
    screens: screensLine(subject),
    steps: stepsLine(subject),
    plan: planLine(subject),
    agents: agentsLine({ ...subject, plans }),
    pulls: pullsLine(subject),
    overlaps: overlapsLine(subject),
    tasks: tasksLine(subject),
    costs: costsLine(subject),
    history: historyLine(subject),
  };
  const at =
    path?.find((p) => p.state === "you") ??
    path?.find((p) => p.state === "now");
  const place = !at
    ? // All of it is over, or nothing started.
      path?.[0].state === "later"
      ? "code"
      : "merged"
    : // Before the merge, the owner still decides.
      at.id === "merged" || at.id === "ended"
      ? "final"
      : ["work", "evaluation", "completed"].includes(at.id)
        ? // Its answer comes first.
          "final"
        : (at.id as keyof typeof order);
  return order[place].flatMap((id) => (said[id] ? [{ id, ...said[id] }] : []));
}

// The order to show while the owner reads a line: the ones on screen stay where they are,
// because a node that moves loses the focus. A new one comes after the one it follows.
// `held` are the lines that are open or have the focus.
export function settle(
  before: LineId[],
  next: LineId[],
  held: Set<LineId>,
): LineId[] {
  if (!held.size) return next;
  const kept = before.filter((id) => next.includes(id) || held.has(id));
  return next.reduce((all, id, i) => {
    if (all.includes(id)) return all;
    const at = i ? all.indexOf(next[i - 1]) + 1 : 0;
    return all.toSpliced(at, 0, id);
  }, kept);
}
