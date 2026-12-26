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

function eventOf(condition: Condition, awaited: string) {
  switch (condition.type) {
    case "agent":
      return `the agent “${awaited}” finishes`;
    case "pr":
      return `#${condition.number} “${awaited}” is merged`;
    case "task":
      return `the task “${awaited}” is completed`;
  }
}

export const conditionLabel = (condition: Condition, awaited: string) =>
  "When " + eventOf(condition, awaited);

// For a notice, which is short, so the number of a pull request is enough.
export const startLabel = (condition: Condition, awaited: string) =>
  `It starts when ${condition.type === "pr" ? `#${condition.number} is merged` : eventOf(condition, awaited)}.`;
