import { amountOf, type Usage } from "./prices.ts";
import { type Cost } from "./schema/costs.ts";

export const noCost: Cost = {
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  amount: 0,
};

const usedNothing = ({ tokens }: Cost) =>
  !Object.values(tokens).some((count) => count > 0);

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
    if (!cost || (usedNothing(cost) && !cost.partial)) continue;
    for (const kind of ["input", "output", "cacheRead", "cacheWrite"] as const)
      tokens[kind] += cost.tokens[kind];
    if (cost.amount !== undefined) amount = (amount ?? 0) + cost.amount;
    if (cost.partial) partial = true;
  }
  if (partial) return { tokens, amount, partial: true };
  return { tokens, amount: amount ?? 0 };
}
