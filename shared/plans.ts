import { type Condition, type ProfileId } from "./schema.ts";

export const planLimits = { planned: 10, running: 3, days: 14 };

// It can push, so a person must start it.
export const canPlan = (profile: ProfileId) => profile !== "review-fixer";

export const planItem = (id: string) => "Plan:" + id;

export function conditionLabel(condition: Condition, awaited: string) {
  switch (condition.type) {
    case "agent":
      return `When the agent “${awaited}” finishes`;
    case "pr":
      return `When #${condition.number} “${awaited}” is merged`;
    case "task":
      return `When the task “${awaited}” is completed`;
  }
}
