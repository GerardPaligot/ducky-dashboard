import { chatJob } from "../../../shared/chat.ts";
import { addCosts } from "../../../shared/costs.ts";
import {
  type AgentCost,
  type CostPeriod,
  type ProjectCosts,
  type TaskCosts,
} from "../../../shared/schema/costs.ts";
import { isUnknown } from "../../lib/costs.ts";
import { modelOf, startedBy, talkSize, used, works } from "../data/costs.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { projectOf } from "./projects.ts";
import { withChats } from "./chats.ts";

type Work = (typeof works)[number];

const daysSince = (date: string) =>
  (Date.now() - Date.parse(date)) / 86_400_000;

// What the agents on the page used, by launch. A larger task is one with a larger number.
function launched(): Work[] {
  const { assignments, workflows } = read();
  return assignments!.flatMap(
    ({ agentId, botId, createdAt, profile, projectId, ...more }): Work[] => {
      const { existingAgentId, provider, requestId, taskId } = more;
      if (!agentId || !taskId) return [];
      const model = modelOf[provider];
      const size =
        (1 + (Number(taskId.match(/\d+$/)?.[0]) % 4)) *
        (profile === "auto" ? 1.5 : 0.5);
      const work = {
        ...{ projectId, taskId, agentId, botId, model },
        days: daysSince(createdAt),
        started: existingAgentId ? undefined : startedBy[agentId],
      };
      const opened = workflows!.runs.some((r) => r.id === requestId && r.pull);
      return [
        { ...work, step: profile, cost: used(model, size) },
        ...(opened
          ? [{ ...work, step: "publish" as const, cost: used(model, 0.2) }]
          : []),
      ];
    },
  );
}

function talks(): Work[] {
  const { agents, chats } = withChats(read());
  return agents.flatMap(({ chat, id, updatedAt }): Work[] =>
    chat
      ? [
          {
            ...{ projectId: chat, agentId: id, step: chatJob },
            botId: chats!.find((c) => c.agentId === id)?.botId,
            ...{ days: daysSince(updatedAt), model: modelOf.claude },
            cost: used(modelOf.claude, talkSize),
          },
        ]
      : [],
  );
}

const all = (projectId: string) =>
  [...launched(), ...works, ...talks()].filter(
    (w) => w.projectId === projectId,
  );

const total = (list: Work[]) => addCosts(list.map((w) => w.cost));

// The most expensive first.
function grouped<Key>(list: Work[], keyOf: (work: Work) => Key) {
  return [...new Set(list.map(keyOf))]
    .map((key) => [key, list.filter((w) => keyOf(w) === key)] as const)
    .map(([key, works]) => ({ key, works, cost: total(works) }))
    .sort((a, b) => (b.cost.amount ?? 0) - (a.cost.amount ?? 0));
}

function agentOf(works: Work[]): AgentCost {
  const [{ agentId, botId }] = works;
  const models = works.flatMap((w) => w.model ?? []);
  return {
    ...{ agentId, botId },
    steps: [...new Set(works.map((w) => w.step))],
    models: [...new Set(models)],
    started: Math.max(...works.map((w) => w.started ?? 0)),
    cost: works.some((w) => w.cost) ? total(works) : undefined,
  };
}

// The tasks that are completed, or that are not listed any more.
function mergedOf(list: Work[]) {
  const { tasks } = read();
  return grouped(
    list.filter((w) => w.taskId),
    (w) => w.taskId!,
  )
    .filter(({ key }) => !tasks.some((t) => t.id === key && !t.completed))
    .map(({ key: taskId, works, cost }) => ({
      ...{ taskId, cost },
      days: Math.min(...works.map((w) => w.days)),
    }));
}

// Who or what nobody could read has no share, as on the server.
const shares = <Key>(list: Work[], keyOf: (work: Work) => Key) =>
  grouped(
    list.filter((w) => w.cost),
    keyOf,
  );

function periodOf(everything: Work[], days: 7 | 30): CostPeriod {
  const list = everything.filter((w) => w.days < days);
  const chats = list.filter((w) => !w.taskId);
  const merged = mergedOf(everything).filter((m) => m.days < days);
  const amounts = merged.flatMap((m) => m.cost.amount ?? []);
  return {
    ...{ days, total: total(list) },
    merged: {
      count: merged.length,
      average: amounts.length
        ? amounts.reduce((a, b) => a + b) / amounts.length
        : undefined,
      ...(merged.some((m) => m.cost.partial) && { partial: true }),
    },
    tasks: shares(
      list.filter((w) => w.taskId),
      (w) => w.taskId!,
    )
      .slice(0, 5)
      .map(({ key: taskId, cost }) => ({ taskId, cost })),
    bots: shares(list, (w) => w.botId).map(({ key: botId, cost }) => ({
      ...{ botId, cost },
    })),
    steps: shares(list, (w) => w.step).map(({ key: step, cost }) => ({
      ...{ step, cost },
    })),
    chats: chats.length ? total(chats) : undefined,
  };
}

export const costs: Route[] = [
  {
    method: "GET",
    path: "/api/costs/task",
    answer({ query }): TaskCosts {
      const list = all(projectOf(query.get("project")!).id).filter(
        (w) => w.taskId === query.get("task"),
      );
      return {
        total: total(list),
        agents: grouped(list, (w) => w.agentId).map((g) => agentOf(g.works)),
      };
    },
  },
  {
    method: "GET",
    path: "/api/costs/project",
    answer({ query }): ProjectCosts {
      const list = all(projectOf(query.get("project")!).id);
      return {
        periods: [periodOf(list, 7), periodOf(list, 30)],
        merged: mergedOf(list)
          .filter(({ cost }) => !isUnknown(cost))
          .map(({ taskId, cost }) => ({ taskId, cost })),
      };
    },
  },
];
