import { amountOf, hasPrice, nameOf, type Usage } from "./prices.ts";
import {
  type AgentCost,
  type BotCost,
  type Cost,
  type CostPeriod,
  type CostStep,
  type Merged,
  type Tokens,
} from "./schema/costs.ts";

const dollars = new Intl.NumberFormat("en", {
  style: "currency",
  currency: "USD",
});

export const moneyText = (amount: number) =>
  amount > 0 && amount < 0.01 ? "Under $0.01" : dollars.format(amount);

export const noCost: Cost = {
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  amount: 0,
};

export const sumOf = (tokens: Tokens) =>
  Object.values(tokens).reduce((all, count) => all + count, 0);

export const isUsed = ({ tokens }: Cost) =>
  Object.values(tokens).some((count) => count > 0);

export function costOf(usage: Usage): Cost {
  const { input, output, cacheRead, cacheWrite, cacheWriteLong } = usage;
  const amount = amountOf(usage);
  const tokens = {
    ...{ input, output, cacheRead },
    cacheWrite: cacheWrite + cacheWriteLong,
  };
  if (amount !== undefined) return { tokens, amount };
  const model = nameOf(usage.model);
  const count = sumOf(tokens);
  const speed = usage.fast && hasPrice(model) && { speed: true as const };
  return {
    ...{ tokens, partial: true },
    ...(count && { unpriced: [{ model, tokens: count, ...speed }] }),
  };
}

type Unpriced = NonNullable<Cost["unpriced"]>;

function joined(all: Unpriced): Pick<Cost, "unpriced"> {
  if (!all.length) return {};
  const groups = Map.groupBy(all, (u) => JSON.stringify([u.model, u.speed]));
  const unpriced = [...groups.values()].map((same) => ({
    ...same[0],
    tokens: same.reduce((sum, u) => sum + u.tokens, 0),
  }));
  return { unpriced: unpriced.sort((a, b) => b.tokens - a.tokens) };
}

// One that is undefined is unknown, so the total is not complete.
export function addCosts(costs: (Cost | undefined)[]): Cost {
  const tokens = { ...noCost.tokens };
  let amount: number | undefined;
  let partial = false;
  const unpriced: Unpriced = [];
  for (const cost of costs) {
    if (!cost) partial = true;
    // What used nothing says nothing about the prices.
    if (!cost || (!isUsed(cost) && !cost.partial)) continue;
    for (const kind of ["input", "output", "cacheRead", "cacheWrite"] as const)
      tokens[kind] += cost.tokens[kind];
    if (cost.amount !== undefined) amount = (amount ?? 0) + cost.amount;
    if (cost.partial) partial = true;
    unpriced.push(...(cost.unpriced ?? []));
  }
  if (partial) return { tokens, amount, partial: true, ...joined(unpriced) };
  return { tokens, amount: amount ?? 0 };
}

// What was used at a moment, and for what. Without a cost, it is unknown.
export interface Spent {
  at: string;
  cost?: Cost;
  // The helper agent that used it.
  by?: string;
  // The largest context of what this has.
  largest?: number;
  // How many compactions it has. Absent when they are unknown.
  compactions?: number;
  // The launch or the message that it was for.
  turn: {
    agentId?: string;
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
  const size = (cost?: Cost) => (cost ? sumOf(cost.tokens) : -1);
  return (b?.amount ?? -1) - (a?.amount ?? -1) || size(b) - size(a);
}

type Context = Pick<Spent, "by" | "compactions" | "largest">;

// The context of one agent. A helper agent has its own, which says nothing about it.
export function contextOf(
  spent: Context[],
): Pick<AgentCost, "compactions" | "largest"> {
  const own = spent.filter((s) => !s.by);
  const sizes = own.flatMap((s) => s.largest ?? []);
  // Without a message, nobody knows if there was a compaction.
  if (!sizes.length) return {};
  const isKnown = own.every(
    (s) => s.largest === undefined || s.compactions !== undefined,
  );
  return {
    largest: sizes.reduce((a, b) => Math.max(a, b)),
    ...(isKnown && {
      compactions: own.reduce((sum, s) => sum + (s.compactions ?? 0), 0),
    }),
  };
}

function medianOf(numbers: number[]) {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return Math.round(
    (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2,
  );
}

// The usual context of the agents of a bot. An agent with an unknown number is left out.
function usualOf(spent: Spent[]): Pick<BotCost, "compactions" | "largest"> {
  const agents = [...Map.groupBy(spent, (s) => s.turn.agentId).values()].map(
    contextOf,
  );
  const sizes = agents.flatMap((a) => a.largest ?? []);
  const times = agents.flatMap((a) => a.compactions ?? []);
  return {
    ...(sizes.length && { largest: medianOf(sizes) }),
    ...(times.length && {
      compactions: times.reduce((a, b) => a + b) / times.length,
    }),
  };
}

// What each bot used, the most expensive first. One that nobody could read stays, because
// it worked.
const botsIn = (spent: Spent[]): BotCost[] =>
  [...Map.groupBy(spent, (s) => s.turn.botId)]
    .map(([botId, own]) => ({
      ...(botId && { botId }),
      cost: totalOf(own),
      times: new Set(own.map(({ turn }) => turn.launch ?? turn)).size,
      ...usualOf(own),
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

type MergedTask = { at: string; cost?: Cost; designed?: boolean };

function averageOf(done: MergedTask[]): Merged {
  const amounts = done.flatMap((m) => m.cost?.amount ?? []);
  return {
    count: done.length,
    average: amounts.length
      ? amounts.reduce((a, b) => a + b) / amounts.length
      : undefined,
    ...(done.some((m) => m.cost?.partial) && { partial: true as const }),
  };
}

// With fewer tasks on one side, one expensive task decides the average.
export const enoughTasks = 5;

// What the page says about the two averages. Undefined while no task had a design.
export function designNote({ designs }: Pick<CostPeriod, "designs">) {
  if (!designs.with.count) return;
  const small =
    "Small tasks often have no design, so the two groups are not the same.";
  return [designs.with, designs.without].some((m) => m.count < enoughTasks)
    ? `It is too early to compare: that needs ${enoughTasks} merged tasks of each. ${small}`
    : small;
}

// Without a number, everything. The periods that a page can show.
export const costDays = [7, 30, 90, undefined] as const;

// When the last `days` days start, which is a moment and not midnight.
export const startOf = (days: number, now: number) =>
  new Date(now - days * 86_400_000).toISOString();

export function periodOf(
  days: CostPeriod["days"],
  spent: Spent[],
  // The merged tasks, with all that each one cost.
  merged: MergedTask[],
  now = Date.now(),
): CostPeriod {
  const start = (times: number) => days && startOf(times * days, now);
  const between =
    (from = "", to?: string) =>
    ({ at }: { at: string }) =>
      at >= from && (!to || at < to);
  const comparedIn = (isIn: (item: { at: string }) => boolean) => ({
    merged: averageOf(merged.filter(isIn)),
    bots: botsIn(spent.filter(isIn)),
  });
  const isRecent = between(start(1));
  const [designed = [], others = []] = [true, false].map((designed) =>
    merged.filter((m) => isRecent(m) && !!m.designed === designed),
  );
  const recent = spent.filter(isRecent);
  const talks = recent.filter((s) => s.turn.chat);
  return {
    days,
    total: totalOf(recent),
    ...comparedIn(isRecent),
    tasks: tasksIn(recent).slice(0, 5),
    designs: { with: averageOf(designed), without: averageOf(others) },
    chats: talks.length ? totalOf(talks) : undefined,
    before: days ? comparedIn(between(start(2), start(1))) : undefined,
  };
}
