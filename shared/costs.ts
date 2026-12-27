import { amountOf, type Usage } from "./prices.ts";
import { type Cost, type CostPeriod, type CostStep } from "./schema/costs.ts";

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
  turn: {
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

// The most expensive first, without those that are unknown. The total then says that it
// is not complete.
const shares = <K>(spent: Spent[], keyOf: (turn: Spent["turn"]) => K) =>
  [...Map.groupBy(spent, (s) => keyOf(s.turn))]
    .map(([key, spent]) => ({ key, cost: totalOf(spent) }))
    .filter(({ cost }) => isUsed(cost))
    .sort((a, b) => byCost(a.cost, b.cost));

export function periodOf(
  days: CostPeriod["days"],
  spent: Spent[],
  // The merged tasks, with all that each one cost.
  merged: { at: string; cost?: Cost }[],
): CostPeriod {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const recent = spent.filter((s) => s.at >= since);
  const done = merged.filter((m) => m.at >= since);
  const amounts = done.flatMap((m) => m.cost?.amount ?? []);
  const talks = recent.filter((s) => s.turn.chat);
  return {
    days,
    total: totalOf(recent),
    merged: {
      count: done.length,
      average: amounts.length
        ? amounts.reduce((a, b) => a + b) / amounts.length
        : undefined,
      ...(done.some((m) => m.cost?.partial) && { partial: true }),
    },
    tasks: shares(recent, (t) => t.taskId)
      .flatMap(({ key, cost }) => (key ? { taskId: key, cost } : []))
      .slice(0, 5),
    bots: shares(recent, (t) => t.botId).map(({ key, cost }) => ({
      ...(key && { botId: key }),
      cost,
    })),
    steps: shares(recent, (t) => t.step).map(({ key, cost }) => ({
      step: key,
      cost,
    })),
    chats: talks.length ? totalOf(talks) : undefined,
  };
}
