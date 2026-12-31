import {
  type AgentCost,
  type Cost,
  type CostStep,
} from "../../shared/schema/costs.ts";
import { sumOf } from "../../shared/costs.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { stepNames } from "../../shared/workflows-words.ts";

const unknown = "Unknown";

const dollars = new Intl.NumberFormat("en", {
  style: "currency",
  currency: "USD",
});
const compact = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export const moneyText = (amount: number) =>
  amount > 0 && amount < 0.01 ? "Under $0.01" : dollars.format(amount);

export const countText = (count: number) => compact.format(count);

export const tokensText = ({ tokens }: Cost) =>
  countText(sumOf(tokens)) + " tokens";

// Nothing is known of it. A total has no amount and no token when every part is unknown.
export const isUnknown = (cost?: Cost) =>
  !cost || (cost.amount === undefined && !sumOf(cost.tokens));

// A cost in one or two short texts. It never says 0 for what nobody could read.
export function costText(cost?: Cost): { main: string; more?: string } {
  if (!cost || isUnknown(cost)) return { main: unknown };
  const tokens = tokensText(cost);
  if (cost.amount === undefined)
    return { main: tokens, more: "No known price" };
  return {
    main: moneyText(cost.amount),
    more: cost.partial ? tokens + " · Not complete" : tokens,
  };
}

const whole = new Intl.NumberFormat("en");

// Which tokens have no price, one line for each model.
export const unpricedText = ({ unpriced = [] }: Cost) =>
  unpriced.map(({ model, speed, tokens }) => {
    const name = model === "unknown" ? "a model without a name" : model;
    const where = speed ? " at its speed" : "";
    return `No price for ${name}${where}: ${whole.format(tokens)} tokens`;
  });

export const contextSize = (largest?: number) =>
  largest === undefined ? unknown : countText(largest);

// For the agents of a bot, on average. A few of them never read as none.
export const compactionCount = (average?: number) =>
  average === undefined
    ? unknown
    : average > 0 && average < 0.05
      ? "<0.1"
      : average.toFixed(1);

const compactionText = (count: number) =>
  count === 0
    ? "Never compacted"
    : count === 1
      ? "Compacted once"
      : `Compacted ${count} times`;

// How large the context of an agent became. It never says 0 for what nobody knows.
export const contextText = ({
  compactions,
  largest,
}: Pick<AgentCost, "compactions" | "largest">) =>
  [
    largest === undefined
      ? `Largest context: ${unknown}`
      : `Largest context ${countText(largest)}`,
    compactions === undefined
      ? `Compactions: ${unknown}`
      : compactionText(compactions),
  ].join(" · ");

export const costStepName = (step: CostStep) =>
  step === "publish" ? stepNames.open : profileOf(step).use;
