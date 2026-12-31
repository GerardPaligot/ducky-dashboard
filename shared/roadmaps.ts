import { mergeRefusal } from "./merge.ts";
import { canPlan } from "./plans.ts";
import { type KindId, usesAt } from "./schema/kinds.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type PR } from "./schema/pulls.ts";
import {
  type After,
  type AfterPlans,
  type Roadmap,
  type ShownRoadmap,
  type ShownStep,
  type StepState,
  until,
} from "./schema/roadmaps.ts";
import { below } from "./stacks.ts";
import { finishedHere } from "./workflows-words.ts";

export const roadmapItem = (id: string) => "Roadmap:" + id;

// What stays the same in every version of a plan. The steps of other plans name it.
export const topicOf = ({
  id,
  state,
  topic,
}: Pick<Roadmap, "id" | "state" | "topic">) =>
  topic ?? (state.kind === "proposed" ? state.revises : undefined) ?? id;

export const nameOf = ({ name }: Pick<Roadmap, "name">) => name ?? "Plan";

export const counted = (count: number) =>
  count === 1 ? "1 step" : `${count} steps`;

// A plan that nobody named keeps the title of before a project had several.
export const titleOf = ({
  name,
  steps,
}: Pick<ShownRoadmap, "name" | "steps">) =>
  (name ? `${name} · ` : "Plan with ") + counted(steps.length);

export const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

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

type Node = { key: string; after: After; afterPlans?: AfterPlans };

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

// The steps of a plan and of the others, as one list that `circle` can read. The keys of the
// others name their plan, and a key has no "/".
export function joinedSteps(
  topic: string,
  steps: Node[],
  others: { topic: string; steps: Node[] }[],
): { key: string; after: After }[] {
  const joined = (own: string, { key, after, afterPlans = [] }: Node) => {
    const at = (plan: string, step: string) =>
      plan === topic ? step : `${plan}/${step}`;
    return {
      key: at(own, key),
      after: [...afterPlans, ...after.map((a) => ({ ...a, plan: own }))].map(
        ({ plan, step, until }) => ({ step: at(plan, step), until }),
      ),
    };
  };
  return [
    ...steps.map((s) => joined(topic, s)),
    ...others.flatMap((o) => o.steps.map((s) => joined(o.topic, s))),
  ];
}

const placeOf = (wait: { plan?: string; step: string }) =>
  `${wait.plan ?? ""}/${wait.step}`;

const strictest = <T extends After[number] & { plan?: string }>(
  after: T[],
): T[] =>
  [...new Map(after.map((a) => [placeOf(a), a])).values()].map((wait) => ({
    ...wait,
    until: until.options.findLast((event) =>
      after.some((a) => placeOf(a) === placeOf(wait) && a.until === event),
    )!,
  }));

// What a step waits for, once it also gets the waits of a step that is gone. Nobody checked
// that it can start from the code of those, which can block its task. So it needs the merge,
// unless it waited for that code itself.
const inherited = <T extends After[number] & { plan?: string }>(
  own: T[],
  gone: T[],
): T[] =>
  strictest([
    ...own,
    ...gone.map((a) =>
      a.until === "code" &&
      !own.some((o) => placeOf(o) === placeOf(a) && o.until === "code")
        ? { ...a, until: "merged" as const }
        : a,
    ),
  ]);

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
            after: inherited(
              s.after.filter((a) => a.step !== key),
              gone?.after ?? [],
            ),
            ...(gone?.afterPlans?.length && {
              afterPlans: inherited(s.afterPlans ?? [], gone.afterPlans),
            }),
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

// Whether a wait in the same plan is over, as far as the plan says. A step that is left out
// holds nothing back.
export const isMet = (
  { until }: Pick<After[number], "until">,
  step?: Pick<ShownStep, "finished" | "state">,
) =>
  !!step && (isOver(step.state) || (until === "finished" && !!step.finished));

// What the workflow of a step says about its work, in a record and on the page.
type Work = { commit?: string; done?: unknown; stays?: true };

type Awaitable = Pick<Roadmap, "createdAt" | "id" | "state" | "topic"> & {
  steps: Pick<ShownStep, "finished" | "key" | "state">[];
};

const isMetBetween = (
  { state: plan }: Pick<Awaitable, "state">,
  { finished, state }: Awaitable["steps"][number],
  { until }: AfterPlans[number],
  work?: Work,
) => {
  if (state.kind === "done") return true;
  if (until === "finished") return !!finished;
  if (until === "merged") return !!(work?.stays && work.done);
  // Nothing starts from code that the owner gave up, or that needs them in a plan that ended,
  // because nobody asks about it there. The step would wait forever.
  return (
    !!work?.commit &&
    state.kind !== "left" &&
    (plan.kind === "running" || !needsOwner(state))
  );
};

// The last one first. A plan that ended can have the same topic as a later one.
export const lastFirst = <P extends Pick<Roadmap, "createdAt">>(plans: P[]) =>
  plans.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

// Where a wait for a step of another plan is, for the server and for the page. Only the last
// plan that has the step counts, because an older one can have another task with its key.
export function awaitedIn<P extends Awaitable>(
  plans: P[],
  wait: AfterPlans[number],
  workOf: (step: P["steps"][number]) => Work | undefined,
): {
  kind: "met" | "waits" | "lost";
  // Absent when nothing has them any more.
  roadmap?: P;
  step?: P["steps"][number];
} {
  const versions = lastFirst(
    plans.filter(
      (r) =>
        r.state.kind !== "proposed" &&
        r.state.kind !== "refused" &&
        topicOf(r) === wait.plan,
    ),
  );
  const stepIn = (roadmap?: P) =>
    roadmap?.steps.find((s) => s.key === wait.step);
  const roadmap = versions.find(stepIn);
  const step = stepIn(roadmap);
  // A wait that is met stays met, whatever became of that plan.
  if (roadmap && step && isMetBetween(roadmap, step, wait, workOf(step)))
    return { kind: "met", roadmap, step };
  const running = versions.find((r) => r.state.kind === "running");
  return running && running === roadmap && step?.state.kind !== "left"
    ? { kind: "waits", roadmap, step }
    : { kind: "lost", roadmap: running ?? roadmap ?? versions[0], step };
}

export const hasStarted = ({ kind }: StepState) =>
  !["waiting", "stopped", "unconfirmed", "left"].includes(kind);

export const needsOwner = ({ kind }: StepState) =>
  kind === "stopped" || kind === "unconfirmed" || kind === "held";

export const isOver = ({ kind }: StepState) =>
  kind === "done" || kind === "left";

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
  | ReturnType<typeof finishedHere>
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
      if (state.here) return { tone: "passed", label: finishedHere(state.on) };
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
