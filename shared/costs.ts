import { amountOf, type Usage } from "./prices.ts";
import {
  type BotCost,
  type Cost,
  type CostPeriod,
  type CostStep,
} from "./schema/costs.ts";

export const noCost: Cost = {
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  amount: 0,
};

export const isUsed = ({ tokens }: Cost) =>
  Object.values(tokens).some((count) => count > 0);

export function costOf(usage: Usage): Cost {
  const { input, output, cacheRead, cacheWrite, cacheWriteLong } = usage;
  const amount = amountOf(usage);
  return {
    tokens: {
      ...{ input, output, cacheRead },
      cacheWrite: cacheWrite + cacheWriteLong,
    },
    ...(amount === undefined ? { partial: true } : { amount }),
  };
}

// One that is undefined is unknown, so the total is not complete.
export function addCosts(costs: (Cost | undefined)[]): Cost {
  const tokens = { ...noCost.tokens };
  let amount: number | undefined;
  let partial = false;
  for (const cost of costs) {
    if (!cost) partial = true;
    // What used nothing says nothing about the prices.
    if (!cost || (!isUsed(cost) && !cost.partial)) continue;
    for (const kind of ["input", "output", "cacheRead", "cacheWrite"] as const)
      tokens[kind] += cost.tokens[kind];
    if (cost.amount !== undefined) amount = (amount ?? 0) + cost.amount;
    if (cost.partial) partial = true;
  }
  if (partial) return { tokens, amount, partial: true };
  return { tokens, amount: amount ?? 0 };
}

// What was used at a moment, and for what. Without a cost, it is unknown.
export interface Spent {
  at: string;
  cost?: Cost;
  // The launch or the message that it was for.
  turn: {
    // Its request ID. A message that asks for the pull request has the one of the launch.
    launch?: string;
    taskId?: string;
    botId?: string;
    step: CostStep;
    // A conversation of the project, which is in no task.
    chat?: boolean;
  };
}

export const totalOf = (spent: Pick<Spent, "cost">[]) =>
  addCosts(spent.map((s) => s.cost));

// The most expensive first. Without a price, the number of tokens decides.
export function byCost(a?: Cost, b?: Cost) {
  const size = (cost?: Cost) =>
    cost ? Object.values(cost.tokens).reduce((x, y) => x + y) : -1;
  return (b?.amount ?? -1) - (a?.amount ?? -1) || size(b) - size(a);
}

// What each bot used, the most expensive first. One that nobody could read stays, because
// it worked.
const botsIn = (spent: Spent[]): BotCost[] =>
  [...Map.groupBy(spent, (s) => s.turn.botId)]
    .map(([botId, own]) => ({
      ...(botId && { botId }),
      cost: totalOf(own),
      times: new Set(own.map(({ turn }) => turn.launch ?? turn)).size,
    }))
    .filter(({ cost }) => isUsed(cost) || cost.partial)
    .sort((a, b) => byCost(a.cost, b.cost));

// The most expensive first, without those that are unknown. The total then says that it
// is not complete.
const tasksIn = (spent: Spent[]) =>
  [...Map.groupBy(spent, (s) => s.turn.taskId)]
    .flatMap(([taskId, own]) => (taskId ? { taskId, cost: totalOf(own) } : []))
    .filter(({ cost }) => isUsed(cost))
    .sort((a, b) => byCost(a.cost, b.cost));

// Without a number, everything. The periods that a page can show.
export const costDays = [7, 30, 90, undefined] as const;

export function periodOf(
  days: CostPeriod["days"],
  spent: Spent[],
  // The merged tasks, with all that each one cost.
  merged: { at: string; cost?: Cost }[],
): CostPeriod {
  const start = (times: number) =>
    days
      ? new Date(Date.now() - times * days * 86_400_000).toISOString()
      : undefined;
  const between =
    (from = "", to?: string) =>
    ({ at }: { at: string }) =>
      at >= from && (!to || at < to);
  const comparedIn = (isIn: (item: { at: string }) => boolean) => {
    const done = merged.filter(isIn);
    const amounts = done.flatMap((m) => m.cost?.amount ?? []);
    return {
      merged: {
        count: done.length,
        average: amounts.length
          ? amounts.reduce((a, b) => a + b) / amounts.length
          : undefined,
        ...(done.some((m) => m.cost?.partial) && { partial: true as const }),
      },
      bots: botsIn(spent.filter(isIn)),
    };
  };
  const now = between(start(1));
  const recent = spent.filter(now);
  const talks = recent.filter((s) => s.turn.chat);
  return {
    days,
    total: totalOf(recent),
    ...comparedIn(now),
    tasks: tasksIn(recent).slice(0, 5),
    chats: talks.length ? totalOf(talks) : undefined,
    before: days ? comparedIn(between(start(2), start(1))) : undefined,
  };
}
