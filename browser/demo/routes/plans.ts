import { repositoryOf } from "../../../shared/links.ts";
import { type Plan, type PlanRequest } from "../../../shared/schema/plans.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { shortcuts } from "../data/tasks.ts";
import { type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { follow } from "./roadmaps.ts";
import { settle, startPlan } from "../starts.ts";

// The owner makes the condition of a plan true, which only the demo offers.
export const meetCondition = (id: string) =>
  change((data) => {
    const plan = data.plans?.list.find((p) => p.id === id);
    if (!plan) return data;
    const { condition } = plan;
    const list = data.plans!.list.map((p): Plan =>
      p.id === id
        ? { ...p, state: { kind: "waiting", queue: { since: ago(0) } } }
        : p,
    );
    return settle({
      ...data,
      plans: { ...data.plans!, list },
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

function handle(data: Snapshot, value: PlanRequest): Snapshot {
  const { list } = data.plans!;
  switch (value.type) {
    case "pause":
      return follow(settle({ ...data, plans: { paused: value.paused, list } }));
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
      const pullTitle = (number?: number) =>
        data.prs.find((p) => p.number === number)?.title;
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
