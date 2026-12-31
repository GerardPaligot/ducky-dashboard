import { agentIdOf } from "../../shared/launches.ts";
import { chosenIn, harnessOf, skillIn } from "../../shared/harness.ts";
import { noPlaceFor } from "../../shared/limits.ts";
import { whoIsOn } from "../../shared/occupied.ts";
import { pausedNote, planItem } from "../../shared/plans.ts";
import { overQuota, quotaNote, quotaOf } from "../../shared/quotas.ts";
import { type ComputerId } from "../../shared/places.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Queue } from "../../shared/schema/limits.ts";
import { type Plan, type PlanState } from "../../shared/schema/plans.ts";
import { type AccountRef } from "../../shared/schema/quotas.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { goneTool } from "../../shared/tool-names.ts";
import { ago } from "./data/basics.ts";
import { quotas } from "./data/quotas.ts";
import { pluginProblem, tools } from "./data/tools.ts";
import { startDesign } from "./routes/designs.ts";
import { startAgent } from "./routes/launch.ts";
import { withRun } from "./runs.ts";

// A start that is ready, but for a place.
type Ready = {
  id: string;
  projectId: string;
  queue: Queue;
  // Absent for this Mac.
  computer?: ComputerId;
  // The one of its launch.
  uses: Partial<AccountRef> & { model?: string; prompt?: string };
};

const readyPlans = ({ plans }: Snapshot) =>
  plans!.list.flatMap(({ afterOthers, createdAt, id, request, state }) => {
    if (state.kind !== "waiting") return [];
    const queue = state.queue ?? (afterOthers && { since: createdAt });
    return queue
      ? [
          {
            ...{ id, projectId: request.projectId, queue, uses: request },
            computer: request.computer,
          },
        ]
      : [];
  });

// Only a review waits in the demo. Each of its reviewers is one start.
const readyReviews = ({ bots, workflows }: Snapshot) =>
  (workflows?.runs ?? []).flatMap(({ id, projectId, state, steps }) =>
    state.kind === "waiting" && state.queue
      ? steps
          .filter((s) => s.review === "waiting")
          .map((step) => ({
            ...{ id, projectId, queue: state.queue!, step },
            uses: bots!.find((b) => b.id === step.by)!.settings,
          }))
      : [],
  );

// The missing tool that holds back a start, and why.
function heldByTool({ orchestrator, prompt, provider }: Ready["uses"]) {
  if (!orchestrator || !provider) return;
  const ref = { orchestrator, provider };
  const tool = tools[orchestrator].find((t) => t.id === provider);
  const note = tool ? tool.problem : goneTool(ref);
  if (note) return { tool: ref, note };
  const [name, skill] = skillIn(prompt)?.split(":") ?? [];
  const lost = name && skill && pluginProblem(ref, name, skill);
  return lost
    ? { tool: { ...ref, plugin: lost.plugin }, note: lost.reason }
    : undefined;
}

// The account that holds back a start, and why.
function heldByAccount(
  { limits }: Snapshot,
  { orchestrator, provider, account, model }: Ready["uses"],
) {
  if (!orchestrator || !provider || !account) return;
  const ref = { orchestrator, provider, account };
  const over = overQuota(
    quotaOf(quotas, ref),
    limits!.account,
    undefined,
    model,
  );
  return (
    over && {
      account: { ...ref, model, until: over.resetsAt },
      note: quotaNote(ref, over),
    }
  );
}

// What holds back a start, as on the server.
function held(
  data: Snapshot,
  { computer, id, projectId, queue, uses }: Ready,
):
  | (Pick<Queue, "by" | "account" | "tool" | "computer" | "full"> & {
      note: string;
    })
  | undefined {
  if (data.plans!.paused) return { by: "switch", note: pausedNote };
  const there = data.computers?.find((c) => c.id === computer);
  if (computer && there?.state !== "ready")
    return {
      computer,
      note: there
        ? `${there.name} does not answer.`
        : "Its computer is turned off in Settings.",
    };
  const waits = heldByTool(uses) ?? heldByAccount(data, uses);
  if (waits) return waits;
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
    { sourceId: sourceOf(projectId) ?? "", computer },
    data.limits!,
    taken.map((a) => ({
      sourceId: sourceOf(a.projectId),
      computer: a.computer,
    })),
    earlier.flatMap((s) => {
      const sourceId = sourceOf(s.projectId);
      return sourceId
        ? [{ sourceId, computer: "computer" in s ? s.computer : undefined }]
        : [];
    }),
    there?.name,
  );
}

export function startPlan(data: Snapshot, plan: Plan): Snapshot {
  const { designer, ...build } = plan.request;
  return {
    ...(designer
      ? startDesign(data, { request: designer, build })
      : startAgent(data, build)),
    plans: {
      ...data.plans!,
      list: data.plans!.list.filter((p) => p.id !== plan.id),
    },
  };
}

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

// Who works on the task of a plan. The demo always knows which agents are at rest.
function othersOn(data: Snapshot, plan: Plan) {
  const { agents, bots, projects, prs, tasks, workflows } = data;
  const resting = new Set(
    agents.flatMap((a) =>
      ["running", "waiting"].includes(a.status) ? [] : [a.id],
    ),
  );
  return whoIsOn(plan, {
    ...{ agents, prs, tasks, bots: bots!, projects: projects! },
    assignments: data.assignments!.map((a) =>
      resting.has(agentIdOf(a) ?? "") ? { ...a, ended: true } : a,
    ),
    runs: workflows!.runs,
  });
}

function tryPlan(data: Snapshot, ready: Ready): Snapshot {
  const { id, queue } = ready;
  const plan = data.plans!.list.find((p) => p.id === id)!;
  // The owner approved another prompt. The server compares all of it.
  const { profile, projectId, prompt, provider } = plan.request;
  const { sourceId = "" } =
    data.projects!.find((p) => p.id === projectId) ?? {};
  const chosen = chosenIn(harnessOf(sourceId, data), profile, provider);
  if (skillIn(prompt) !== (chosen && `${chosen.plugin}:${chosen.skill}`))
    return withPlan(data, id, {
      kind: "stopped",
      reason:
        "The prompt would now be different. Review it, then plan it again.",
    });
  const reason = held(data, ready);
  if (reason) {
    const { note, ...by } = reason;
    return withPlan(data, id, {
      ...{ kind: "waiting", note },
      queue: { since: queue.since, ...by },
    });
  }
  const others = othersOn(data, plan);
  if (others)
    return withPlan(
      data,
      id,
      plan.afterOthers
        ? { kind: "waiting", note: others, queue: { since: queue.since } }
        : { kind: "stopped", asks: true, reason: others },
    );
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
  const reason = held(data, ready);
  if (reason) {
    const { note, ...by } = reason;
    return withRun(data, id, (run) => ({
      ...run,
      state: {
        ...{ kind: "waiting", step: "review", note },
        queue: { since: queue.since, ...by },
      },
    }));
  }
  const { projectId, pull, taskId } = data.workflows!.runs.find(
    (r) => r.id === id,
  )!;
  const { instructions, settings } = data.bots!.find((b) => b.id === step.by)!;
  const next = startAgent(data, {
    ...settings,
    ...{ requestId: step.requestId!, projectId, taskId },
    ...{ prNumber: pull!.number, profile: step.use!, prompt: "" },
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
  for (const { id, afterOthers, condition, state } of data.plans?.list ?? [])
    if (
      state.kind === "waiting" &&
      !afterOthers &&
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
