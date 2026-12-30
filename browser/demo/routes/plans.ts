import {
  assignedTaskIds,
  linksTask,
  repositoryOf,
} from "../../../shared/links.ts";
import { planTasks } from "../../../shared/occupied.ts";
import { type Plan, type PlanRequest } from "../../../shared/schema/plans.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { shortcuts } from "../data/tasks.ts";
import { type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { follow } from "./roadmaps.ts";
import { settle, startPlan } from "../starts.ts";

// These plans have what they waited for, so only a place can hold them back.
const ready = (data: Snapshot, isMet: (plan: Plan) => boolean): Snapshot => ({
  ...data,
  plans: {
    ...data.plans!,
    list: data.plans!.list.map((p) =>
      p.state.kind === "waiting" && isMet(p)
        ? { ...p, state: { kind: "waiting", queue: { since: ago(0) } } }
        : p,
    ),
  },
});

// The owner makes the condition of a plan true, which only the demo offers. One that
// waits for who is on its task waits for no other agent any more.
export const meetCondition = (id: string) =>
  change((data) => {
    const plan = data.plans?.list.find((p) => p.id === id);
    if (!plan) return data;
    const { afterOthers, condition } = plan;
    const isAwaited = (a: Agent) =>
      afterOthers
        ? ["running", "waiting"].includes(a.status) &&
          planTasks(plan).some((id) => assignedTaskIds(a, data).includes(id))
        : condition.type === "agent" && a.id === condition.id;
    return settle({
      ...ready(data, (p) => p.id === id),
      agents: data.agents.map((a) =>
        isAwaited(a)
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
export const afterMerge = (data: Snapshot, url: string, closed: string[]) =>
  settle(
    ready(data, ({ condition, request }) => {
      const { repository } =
        data.projects!.find((p) => p.id === request.projectId) ?? {};
      return condition.type === "pr"
        ? url === `https://github.com/${repository}/pull/${condition.number}`
        : condition.type === "task" && closed.includes(condition.id);
    }),
  );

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
    case "wait":
      return settle({
        ...data,
        plans: {
          ...data.plans!,
          list: list.map((p) =>
            p.id === value.id && p.state.kind === "stopped" && p.state.asks
              ? {
                  ...p,
                  afterOthers: true,
                  state: { kind: "waiting", note: p.state.reason },
                }
              : p,
          ),
        },
      });
    case "start": {
      const plan = list.find((p) => p.id === value.id);
      return plan ? startPlan(data, plan) : data;
    }
    case "create": {
      const { request, always, byHand, condition, replaces } = value;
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
        ...{ always, byHand },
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
