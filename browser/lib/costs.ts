import {
  type Cost,
  type CostStep,
  type Tokens,
} from "../../shared/schema/costs.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { stepNames } from "../../shared/workflows-words.ts";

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

const sum = (tokens: Tokens) =>
  Object.values(tokens).reduce((all, count) => all + count, 0);

export const tokensText = ({ tokens }: Cost) =>
  countText(sum(tokens)) + " tokens";

// Nothing is known of it. A total has no amount and no token when every part is unknown.
export const isUnknown = (cost?: Cost) =>
  !cost || (cost.amount === undefined && !sum(cost.tokens));

// A cost in one or two short texts. It never says 0 for what nobody could read.
export function costText(cost?: Cost): { main: string; more?: string } {
  if (!cost || isUnknown(cost)) return { main: "Unknown" };
  const tokens = tokensText(cost);
  if (cost.amount === undefined)
    return { main: tokens, more: "No known price" };
  return {
    main: moneyText(cost.amount),
    more: cost.partial ? tokens + " · Not complete" : tokens,
  };
}

export const costStepName = (step: CostStep) =>
  step === "publish" ? stepNames.open : profileOf(step).use;
