import { type Condition, type Plan } from "./schema/plans.ts";
import { profileOf, type ProfileId } from "./schema/profiles.ts";

// How long a start waits when nothing that it waits for happens.
export const planDays = 14;

// Why a start waits while the switch is off.
export const pausedNote = "Planned starts are paused on the Agents page.";

// A use that can push needs a person who starts it. Only a workflow starts a final check, or
// a look at a blocked agent.
export const canPlan = (use: ProfileId) =>
  !profileOf(use).pushes && use !== "final-checker" && use !== "block-checker";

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

// Once the owner chose to wait for who is on its task, its condition is met.
export const nobodyThere = "nobody works on this task any more";

export const planLabel = ({
  afterOthers,
  awaited,
  condition,
}: Pick<Plan, "afterOthers" | "awaited" | "condition">) =>
  afterOthers ? "When " + nobodyThere : conditionLabel(condition, awaited);

// For a notice, which is short, so the number of a pull request is enough.
export const startLabel = (condition: Condition, awaited: string) =>
  `It starts when ${condition.type === "pr" ? `#${condition.number} is merged` : eventOf(condition, awaited)}.`;
