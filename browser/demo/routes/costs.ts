import { chatJob } from "../../../shared/chat.ts";
import {
  byCost,
  contextOf,
  costDays,
  periodOf,
  totalOf,
} from "../../../shared/costs.ts";
import {
  type AgentCost,
  type ProjectCosts,
  type TaskCosts,
} from "../../../shared/schema/costs.ts";
import { mergeDaysOf, type ProblemsOf } from "../../../shared/merge-days.ts";
import { hasCode } from "../../../shared/tasks.ts";
import { isUnknown } from "../../lib/costs.ts";
import {
  contextAt,
  modelOf,
  startedBy,
  talkSize,
  used,
  works,
  type Work,
} from "../data/costs.ts";
import { project as clock } from "../data/alone.ts";
import * as invented from "../data/merges.ts";
import { project as plants } from "../data/roadmaps.ts";
import { works as looked } from "../data/garden.ts";
import { works as learned } from "../data/lessons.ts";
import { works as recorded } from "../data/results.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { projectOf } from "./projects.ts";
import { resultsOf } from "./results.ts";
import { withChats } from "./chats.ts";

// What the agents on the page used, by launch. A larger task is one with a larger number.
function launched(): Work[] {
  const { assignments, workflows } = read();
  return assignments!.flatMap(
    ({ agentId, botId, createdAt, profile, projectId, ...more }): Work[] => {
      const { existingAgentId, provider, requestId, taskId } = more;
      if (!agentId || !taskId) return [];
      const model: string | undefined = modelOf[provider];
      const size =
        (1 + (Number(taskId.match(/\d+$/)?.[0]) % 4)) *
        (profile === "auto" ? 1.5 : 0.5);
      const work = {
        ...{ projectId, taskId, agentId, botId, model },
        ...{ launch: requestId, at: createdAt },
        started: existingAgentId ? undefined : startedBy[agentId],
      };
      const opened = workflows!.runs.some((r) => r.id === requestId && r.pull);
      return [
        { ...work, step: profile, cost: model ? used(model, size) : undefined },
        ...(opened
          ? [
              {
                ...work,
                step: "publish" as const,
                cost: model ? used(model, 0.2) : undefined,
              },
            ]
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
            ...{ at: updatedAt, chat: true, model: modelOf.claude },
            cost: used(modelOf.claude, talkSize),
          },
        ]
      : [],
  );
}

function all(projectId: string) {
  const known = new Set<string>();
  return [
    ...launched(),
    ...works,
    ...recorded,
    ...learned,
    ...looked,
    ...talks(),
  ]
    .filter((w) => w.projectId === projectId)
    .map((work) => {
      const isFirst = !known.has(work.agentId);
      known.add(work.agentId);
      return { ...work, ...contextAt(work, isFirst) };
    });
}

type Shown = ReturnType<typeof all>[number];

// The most expensive first.
const grouped = (list: Shown[], keyOf: (work: Shown) => string) =>
  [...Map.groupBy(list, keyOf)]
    .map(([key, works]) => ({ key, works, cost: totalOf(works) }))
    .sort((a, b) => byCost(a.cost, b.cost));

function agentOf(works: Shown[]): AgentCost {
  const [{ agentId, botId }] = works;
  const models = works.flatMap((w) => w.model ?? []);
  return {
    ...{ agentId, botId },
    steps: [...new Set(works.map((w) => w.step))],
    models: [...new Set(models)],
    started: Math.max(...works.map((w) => w.started ?? 0)),
    cost: works.some((w) => w.cost) ? totalOf(works) : undefined,
    ...contextOf(works),
  };
}

// The tasks that are completed, or that are not listed any more.
function mergedOf(list: Shown[]) {
  const { tasks } = read();
  return grouped(
    list.filter((w) => w.taskId),
    (w) => w.taskId!,
  )
    .filter(({ key }) => !tasks.some((t) => t.id === key && !t.completed))
    .map(({ key: taskId, works, cost }) => ({
      ...{ taskId, cost },
      designed: works.some((w) => w.step === "architect"),
      at: works
        .map((w) => w.at)
        .sort()
        .at(-1)!,
    }));
}

// The chart of a project, from the same merged tasks as its number.
function chartOf(projectId: string, noticed: { taskId: string; at: string }[]) {
  const { repository } = projectOf(projectId);
  const recorded = resultsOf(projectId);
  const known = new Map(
    projectId === plants.id
      ? invented.merges.map((m) => [m.taskId, m.pulls])
      : [],
  );
  const code = hasCode({ repository });
  const merged = !code
    ? projectId === clock.id
      ? invented.finished.map(({ at, id }) => ({
          ...{ taskId: id, at, pulls: [] },
        }))
      : []
    : noticed.map(({ at, taskId }) => ({
        ...{ taskId, at },
        // The page has no other link between a task of before and its pull request.
        pulls: known.get(taskId) ?? [
          { number: Number(taskId.match(/\d+$/)?.[0]) % 1000, at },
        ],
      }));
  const problems: ProblemsOf = new Map(
    projectId === plants.id ? invented.problems : [],
  );
  for (const { cause, item } of code ? recorded.causes : recorded.workCauses)
    problems.set(cause, [
      ...(problems.get(cause) ?? []),
      { kind: "caused", item },
    ]);
  const since = projectId === plants.id ? invented.since : recorded.since;
  return (days: number, now: number) =>
    mergeDaysOf({
      ...{ merged, problems, since, days, now },
      checked: code
        ? { from: since, to: new Date(now).toISOString(), failed: false }
        : "yours",
    });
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
        total: totalOf(list),
        agents: grouped(list, (w) => w.agentId).map((g) => agentOf(g.works)),
      };
    },
  },
  {
    method: "GET",
    path: "/api/costs/project",
    answer({ query }): ProjectCosts {
      const { id } = projectOf(query.get("project")!);
      const list = all(id);
      const spent = list.map((turn) => ({
        turn,
        at: turn.at,
        ...{ cost: turn.cost, largest: turn.largest },
        compactions: turn.compactions,
      }));
      const withCost = mergedOf(list);
      const merged = [
        ...withCost,
        ...(id === plants.id ? invented.merges : []),
      ];
      const chart = chartOf(id, merged);
      const now = Date.now();
      return {
        periods: costDays.map((days) => ({
          ...periodOf(days, spent, merged, now),
          ...((days === 7 || days === 30) && { mergeDays: chart(days, now) }),
        })),
        merged: withCost
          .filter(({ cost }) => !isUnknown(cost))
          .map(({ taskId, cost }) => ({ taskId, cost })),
      };
    },
  },
];
