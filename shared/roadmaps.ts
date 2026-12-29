import { mergeRefusal } from "./merge.ts";
import { canPlan } from "./plans.ts";
import { type KindId, usesAt } from "./schema/kinds.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type PR } from "./schema/pulls.ts";
import {
  type After,
  type ShownStep,
  type StepState,
  until,
} from "./schema/roadmaps.ts";
import { below } from "./stacks.ts";
import { finishedHere } from "./workflows-words.ts";

export const roadmapItem = (id: string) => "Roadmap:" + id;

// What a bot can do in a step, the most useful first. A step has a task and no pull
// request yet.
export const stepUses = (kind: KindId) => usesAt(kind, "task").filter(canPlan);

// What a step asks of its teammate. It keeps what it had for the same teammate.
export const stepUse = (
  kind: KindId,
  wanted?: ProfileId,
): ProfileId | undefined => {
  const uses = stepUses(kind);
  return wanted && uses.includes(wanted) ? wanted : uses[0];
};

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
    until: until.options.findLast((event) =>
      after.some((a) => a.step === step && a.until === event),
    )!,
  }));

// Without a step, what waited for it waits for what it waited for. Otherwise a later step
// could start before work that it needs.
export function withoutStep<T extends Node>(steps: T[], key: string): T[] {
  const gone = steps.find((s) => s.key === key);
  // Only a step that was approved for it can start from code that is not merged yet.
  const inherited = (own: After): After =>
    (gone?.after ?? []).map((a) =>
      a.until === "code" &&
      !own.some((o) => o.step === key && o.until === "code")
        ? { ...a, until: "merged" }
        : a,
    );
  return steps
    .filter((s) => s.key !== key)
    .map((s) =>
      s.after.some((a) => a.step === key)
        ? {
            ...s,
            after: strictest([
              ...s.after.filter((a) => a.step !== key),
              ...inherited(s.after),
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

// The steps whose merge another step waits for, at its start or before its pull request.
export const mergesFirst = (steps: Pick<ShownStep, "key" | "after">[]) =>
  new Set(
    steps.flatMap((s) =>
      s.after.filter((a) => a.until !== "finished").map((a) => a.step),
    ),
  );

// The pull request of a step, and why Ducky does not merge it now. Nothing when the lists
// of the code service do not hold it.
export function mergeOf({ pull }: Pick<ShownStep, "pull">, prs: PR[]) {
  const pr = pull && prs.find((p) => p.url === pull.url);
  return pr && { pr, refusal: mergeRefusal(pr, below(pr, prs)) };
}

export type StepLabel =
  | "Waiting"
  | "Needs you"
  | "At work"
  | "In review"
  | "Pull request open"
  | typeof finishedHere
  | "Ready to merge"
  | "Done"
  | "Left out";

export function stepLabel(
  { pull, state }: Pick<ShownStep, "pull" | "state">,
  prs: PR[],
): { tone: string; label: StepLabel } {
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
    case "ready": {
      // Without a code service, the owner merges the branch on this Mac.
      if (state.here) return { tone: "passed", label: finishedHere };
      const merge = mergeOf({ pull }, prs);
      if (!merge || merge.refusal)
        return { tone: "idle", label: "Pull request open" };
      return { tone: "passed", label: "Ready to merge" };
    }
    case "done":
      return { tone: "passed", label: "Done" };
    case "left":
      return { tone: "idle", label: "Left out" };
  }
}
