import { noPlaceFor } from "../../shared/limits.ts";
import { pausedNote, planItem } from "../../shared/plans.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Queue } from "../../shared/schema/limits.ts";
import { type Plan, type PlanState } from "../../shared/schema/plans.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { ago } from "./data/basics.ts";
import { startAgent } from "./routes/launch.ts";

// A start that is ready, but for a place.
type Ready = { id: string; projectId: string; queue: Queue };

const readyPlans = ({ plans }: Snapshot) =>
  plans!.list.flatMap(({ id, request: { projectId }, state }) =>
    state.kind === "waiting" && state.queue
      ? [{ id, projectId, queue: state.queue }]
      : [],
  );

// Only a review waits in the demo. Each of its reviewers is one start.
const readyReviews = ({ workflows }: Snapshot) =>
  (workflows?.runs ?? []).flatMap(({ id, projectId, state, steps }) =>
    state.kind === "waiting" && state.queue
      ? steps
          .filter((s) => s.review === "waiting")
          .map((step) => ({ id, projectId, queue: state.queue!, step }))
      : [],
  );

// What holds back a start, as on the server.
function held(data: Snapshot, { id, projectId, queue }: Ready) {
  if (data.plans!.paused) return { by: "switch" as const, note: pausedNote };
  const sourceOf = (project: string) =>
    data.projects!.find((p) => p.id === project)?.sourceId;
  const taken = data.assignments!.filter(
    (a) =>
      (a.planned || a.workflow) &&
      data.agents.some(
        (x) =>
          x.id === a.agentId && ["running", "waiting"].includes(x.status ?? ""),
      ),
  );
  const earlier = [...readyPlans(data), ...readyReviews(data)]
    .filter((s) => s.id !== id && s.queue.by && s.queue.since < queue.since)
    .sort((a, b) => a.queue.since.localeCompare(b.queue.since));
  return noPlaceFor(
    sourceOf(projectId) ?? "",
    data.limits!,
    taken.map((a) => sourceOf(a.projectId)),
    earlier.flatMap((s) => sourceOf(s.projectId) ?? []),
  );
}

export const startPlan = (data: Snapshot, plan: Plan): Snapshot => ({
  ...startAgent(data, plan.request),
  plans: {
    ...data.plans!,
    list: data.plans!.list.filter((p) => p.id !== plan.id),
  },
});

// The last launch is one that Ducky did by itself.
function byItself(data: Snapshot, more: Partial<Assignment>): Snapshot {
  const [started, ...others] = data.assignments!;
  return { ...data, assignments: [{ ...started, ...more }, ...others] };
}

const withPlan = (data: Snapshot, id: string, state: PlanState): Snapshot => ({
  ...data,
  plans: {
    ...data.plans!,
    list: data.plans!.list.map((p) => (p.id === id ? { ...p, state } : p)),
  },
});

const withRun = (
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

function tryPlan(data: Snapshot, ready: Ready): Snapshot {
  const { id, queue } = ready;
  const plan = data.plans!.list.find((p) => p.id === id)!;
  const { by, note } = held(data, ready) ?? {};
  if (by)
    return withPlan(data, id, {
      ...{ kind: "waiting", note },
      queue: { ...queue, by },
    });
  const next = byItself(startPlan(data, plan), { planned: true });
  return {
    ...next,
    activity: [
      {
        id: Date.now(),
        at: ago(0),
        kind: "plan-started",
        item: planItem(id),
        title: plan.title,
      },
      ...(next.activity ?? []),
    ],
  };
}

function tryReview(
  data: Snapshot,
  ready: ReturnType<typeof readyReviews>[number],
): Snapshot {
  const { id, queue, step } = ready;
  const { by, note } = held(data, ready) ?? {};
  if (by)
    return withRun(data, id, (run) => ({
      ...run,
      state: {
        ...{ kind: "waiting", step: "review", note },
        queue: { ...queue, by },
      },
    }));
  const { projectId, pull, taskId } = data.workflows!.runs.find(
    (r) => r.id === id,
  )!;
  const { instructions, job, settings } = data.bots!.find(
    (b) => b.id === step.by,
  )!;
  const next = startAgent(data, {
    ...settings,
    ...{ requestId: step.requestId!, projectId, taskId },
    ...{ prNumber: pull!.number, profile: job, prompt: "" },
    bot: { id: step.by!, instructions },
    ...{ includeRelated: false, instructions: "" },
  });
  return withRun(byItself(next, { workflow: id }), id, (run) => {
    const steps = run.steps.map((s) =>
      s.requestId === step.requestId ? { ...s, review: "working" as const } : s,
    );
    // It keeps its rank until its last reviewer started.
    return steps.some((s) => s.review === "waiting")
      ? { ...run, steps }
      : { ...run, steps, state: { kind: "waiting", step: "review" } };
  });
}

// Does what the server does every minute. The start that has waited the longest goes
// first.
export function settle(data: Snapshot): Snapshot {
  let next = data;
  for (const { id, condition, state } of data.plans?.list ?? [])
    if (
      state.kind === "waiting" &&
      condition.type === "agent" &&
      data.agents.find((a) => a.id === condition.id)?.stage === "Stopped"
    )
      next = withPlan(next, id, {
        kind: "stopped",
        reason: "The agent it waited for was stopped.",
      });
  const ready = [
    ...readyPlans(next).map((plan) => ({
      since: plan.queue.since,
      start: () => tryPlan(next, plan),
    })),
    ...readyReviews(next).map((review) => ({
      since: review.queue.since,
      start: () => tryReview(next, review),
    })),
  ].sort((a, b) => a.since.localeCompare(b.since));
  for (const { start } of ready) next = start();
  return next;
}
