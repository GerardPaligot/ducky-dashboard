import { chatJobs } from "./chat.ts";
import { canPlan } from "./plans.ts";
import { type ProfileId, profileOf } from "./schema/profiles.ts";
import {
  type After,
  type ShownStep,
  type StepState,
} from "./schema/roadmaps.ts";

export const roadmapItem = (id: string) => "Roadmap:" + id;

// A step has a task and no pull request yet, so a job that needs one cannot do it.
export const canStep = (job: ProfileId) =>
  canPlan(job) && !profileOf(job).requiresPR && !chatJobs.includes(job);

type Node = { key: string; after: After };

// The keys of a circle, in its order. Undefined when there is none.
export function circle(steps: Node[]): string[] | undefined {
  const clear = new Set<string>();
  const walk = (key: string, path: string[]): string[] | undefined => {
    if (path.includes(key)) return path.slice(path.indexOf(key));
    if (clear.has(key)) return;
    for (const { step } of steps.find((s) => s.key === key)?.after ?? []) {
      const found = walk(step, [...path, key]);
      if (found) return found;
    }
    clear.add(key);
  };
  for (const { key } of steps) {
    const found = walk(key, []);
    if (found) return found;
  }
}

const strictest = (after: After): After =>
  [...new Set(after.map((a) => a.step))].map((step) => ({
    step,
    until: after.some((a) => a.step === step && a.until === "merged")
      ? "merged"
      : "finished",
  }));

// Without a step, what waited for it waits for what it waited for. Otherwise a later step
// could start before work that it needs.
export function withoutStep<T extends Node>(steps: T[], key: string): T[] {
  const gone = steps.find((s) => s.key === key);
  return steps
    .filter((s) => s.key !== key)
    .map((s) =>
      s.after.some((a) => a.step === key)
        ? {
            ...s,
            after: strictest([
              ...s.after.filter((a) => a.step !== key),
              ...(gone?.after ?? []),
            ]),
          }
        : s,
    );
}

// The steps as they wait now, once the owner left some of them out.
export const withoutLeft = <T extends Node & { state: StepState }>(
  steps: T[],
): T[] =>
  steps
    .filter((s) => s.state.kind === "left")
    .reduce((rest, { key }) => withoutStep(rest, key), steps);

// Each step after those that it waits for, and otherwise in the order of the lead.
export function inOrder<T extends Node>(steps: T[]): T[] {
  const left = [...steps];
  const ordered: T[] = [];
  while (left.length) {
    const next = left.findIndex(
      ({ after }) => !after.some((a) => left.some((s) => s.key === a.step)),
    );
    // Only a circle has none, and Ducky refuses that.
    ordered.push(...left.splice(Math.max(next, 0), 1));
  }
  return ordered;
}

export const hasStarted = ({ kind }: StepState) =>
  !["waiting", "stopped", "unconfirmed", "left"].includes(kind);

export const needsOwner = ({ kind }: StepState) =>
  kind === "stopped" || kind === "unconfirmed" || kind === "held";

export const isOver = ({ kind }: StepState) =>
  kind === "done" || kind === "left";

// The steps whose merge another step waits for.
export const mergesFirst = (steps: Pick<ShownStep, "key" | "after">[]) =>
  new Set(
    steps.flatMap((s) =>
      s.after.filter((a) => a.until === "merged").map((a) => a.step),
    ),
  );

export function stepLabel(state: StepState): { tone: string; label: string } {
  switch (state.kind) {
    case "waiting":
      return { tone: "idle", label: "Waiting" };
    case "stopped":
    case "unconfirmed":
    case "held":
      return { tone: "waiting", label: "Needs you" };
    case "working":
      return { tone: "running", label: "At work" };
    case "review":
      return { tone: "running", label: "In review" };
    case "ready":
      return { tone: "passed", label: "Ready to merge" };
    case "done":
      return { tone: "passed", label: "Done" };
    case "left":
      return { tone: "idle", label: "Left out" };
  }
}
