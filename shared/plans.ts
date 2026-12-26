import { type Condition } from "./schema/plans.ts";
import { type ProfileId } from "./schema/profiles.ts";

export const planLimits = { planned: 10, running: 3, days: 14 };

// Why a start waits when every place is taken.
export const noRoom = `${planLimits.running} agents that Ducky started are running, or cannot be checked.`;

// Why a start waits while the switch is off.
export const pausedNote = "Planned starts are paused on the Agents page.";

// These can push, so a person must start them.
export const canPlan = (profile: ProfileId) =>
  !["review-fixer", "conflict-fixer", "findings-fixer"].includes(profile);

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
