import { pausedNote, planItem, planLimits } from "../../../shared/plans.ts";
import { linksTask, repositoryOf } from "../../../shared/links.ts";
import {
  type Plan,
  type PlanRequest,
  type PlanState,
} from "../../../shared/schema/plans.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { shortcuts } from "../data/tasks.ts";
import { type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { startAgent } from "./launch.ts";

// The plans whose condition was met in this demo.
const met = new Set<string>();

const startPlan = (data: Snapshot, plan: Plan): Snapshot => ({
  ...startAgent(data, plan.request),
  plans: {
    ...data.plans!,
    list: data.plans!.list.filter((p) => p.id !== plan.id),
  },
});

// Does what the server does every minute.
export function settle(data: Snapshot): Snapshot {
  let next = data;
  for (const plan of data.plans?.list ?? []) {
    if (plan.state.kind !== "waiting") continue;
    const { condition } = plan;
    const mark = (state: PlanState) => {
      const list = next.plans!.list.map((p) =>
        p.id === plan.id ? { ...p, state } : p,
      );
      next = { ...next, plans: { ...next.plans!, list } };
    };
    const agent =
      condition.type === "agent" &&
      next.agents.find((a) => a.id === condition.id);
    const running = next.assignments?.filter(
      (a) =>
        a.planned &&
        next.agents.some((x) => x.id === a.agentId && x.status === "running"),
    ).length;
    if (agent && agent.stage === "Stopped")
      mark({
        kind: "stopped",
        reason: "The agent it waited for was stopped.",
      });
    else if (!met.has(plan.id)) continue;
    else if (next.plans!.paused) mark({ kind: "waiting", note: pausedNote });
    else if (running && running >= planLimits.running)
      mark({
        kind: "waiting",
        note: `${planLimits.running} planned agents are running.`,
      });
    else {
      next = startPlan(next, plan);
      const [started, ...others] = next.assignments!;
      next = {
        ...next,
        assignments: [{ ...started, planned: true }, ...others],
        activity: [
          {
            id: Date.now(),
            at: ago(0),
            kind: "plan-started",
            item: planItem(plan.id),
            title: plan.title,
          },
          ...(next.activity ?? []),
        ],
      };
    }
  }
  return next;
}

// The owner makes the condition of a plan true, which only the demo offers.
export const meetCondition = (id: string) =>
  change((data) => {
    const plan = data.plans?.list.find((p) => p.id === id);
    if (!plan) return data;
    const { condition } = plan;
    met.add(id);
    return settle({
      ...data,
      agents: data.agents.map((a) =>
        condition.type === "agent" && a.id === condition.id
          ? {
              ...a,
              status: "done",
              stage: "Done",
              unread: true,
              updatedAt: ago(0),
            }
          : a,
      ),
      tasks: data.tasks.map((t) =>
        condition.type === "task" && t.id === condition.id
          ? { ...t, completed: true }
          : t,
      ),
      prs: data.prs.filter(
        (p) =>
          condition.type !== "pr" ||
          p.number !== condition.number ||
          repositoryOf(p.url) !==
            data.projects?.find((x) => x.id === plan.request.projectId)
              ?.repository,
      ),
    });
  });

// Starts what waited for a pull request that was merged, or for a task that it closed.
export function afterMerge(data: Snapshot, url: string, closed: string[]) {
  for (const { condition, id, request } of data.plans?.list ?? []) {
    const { repository } =
      data.projects!.find((p) => p.id === request.projectId) ?? {};
    if (
      condition.type === "pr"
        ? url === `https://github.com/${repository}/pull/${condition.number}`
        : condition.type === "task" && closed.includes(condition.id)
    )
      met.add(id);
  }
  return settle(data);
}

function handle(data: Snapshot, value: PlanRequest): Snapshot {
  const { list } = data.plans!;
  switch (value.type) {
    case "pause":
      return settle({ ...data, plans: { paused: value.paused, list } });
    case "cancel":
      return {
        ...data,
        plans: {
          ...data.plans!,
          list: list.filter((p) => p.id !== value.id),
        },
      };
    case "start": {
      const plan = list.find((p) => p.id === value.id);
      return plan ? startPlan(data, plan) : data;
    }
    case "create": {
      const { request, condition, replaces } = value;
      const taskTitle = (id?: string) =>
        [...data.tasks, ...shortcuts].find((t) => t.id === id)?.title;
      const pullOf = (number?: number) =>
        data.prs.find((p) => p.number === number);
      const pullTitle = (number?: number) => pullOf(number)?.title;
      const pr = pullOf(request.prNumber);
      const plan: Plan = {
        id: request.requestId,
        title: taskTitle(request.taskId) ?? pullTitle(request.prNumber) ?? "",
        awaited:
          (condition.type === "agent"
            ? data.agents.find((a) => a.id === condition.id)?.title
            : condition.type === "pr"
              ? pullTitle(condition.number)
              : taskTitle(condition.id)) ?? "",
        condition,
        request,
        taskIds:
          pr && data.tasks.filter((t) => linksTask(pr, t)).map((t) => t.id),
        createdAt: ago(0),
        state: { kind: "waiting" },
      };
      return {
        ...data,
        plans: {
          ...data.plans!,
          list: [...list.filter((p) => p.id !== replaces), plan],
        },
      };
    }
  }
}

export const plans: Route[] = [
  {
    method: "POST",
    path: "/api/plans",
    answer({ value }: Call<PlanRequest>) {
      change((old) => handle(old, value));
      return value.type === "start"
        ? { assignment: read().assignments![0] }
        : undefined;
    },
  },
];
