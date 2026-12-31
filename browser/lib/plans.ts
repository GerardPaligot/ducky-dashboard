import { nobodyThere, startLabel } from "../../shared/plans.ts";
import {
  type Condition,
  type Plan,
  type PlanRequest,
} from "../../shared/schema/plans.ts";
import { onPlan, useClick } from "./clicking.ts";
import { useDucky } from "./ducky.ts";
import { launchNotice, launchedOf, startOf } from "./launch.ts";
import { planEntry } from "../../shared/state/work.ts";

// What a planned agent waits for, with the title that the owner chose.
export type Awaited = { condition: Condition; title: string };

export function planNotice(
  value: PlanRequest,
  answer: unknown,
  paused?: boolean,
  // The title of what a new plan waits for.
  awaited = "",
) {
  if (value.type === "create")
    return (
      `${value.replaces ? "Plan changed" : "Agent planned"}. ${startLabel(value.condition, awaited)}` +
      (paused ? " Planned starts are paused now." : "")
    );
  if (value.type === "cancel") return "Plan removed";
  if (value.type === "wait")
    return (
      `It starts when ${nobodyThere}.` +
      (paused ? " Planned starts are paused now." : "")
    );
  if (value.type === "pause")
    return value.paused ? "Planned starts paused" : "Planned starts resumed";
  return launchNotice(launchedOf(answer));
}

// The queue of the switch of the planned starts, and the name of its note.
export const pauseScope = "plans";

// Changes the planned agents. Each part of a plan reads its own `useOff(onPlan(plan))`.
export function usePlanning() {
  const { data } = useDucky();
  const click = useClick();
  const send = (request: PlanRequest) => ({
    ...{ kind: "plan" as const, request },
    said: (body?: unknown) => planNotice(request, body, data.plans?.paused),
  });
  return {
    pause: (paused: boolean) =>
      click({
        ...send({ type: "pause", paused }),
        ...{ title: "Planned agents", scope: pauseScope },
      }),
    act(type: "start" | "wait" | "cancel", plan: Plan) {
      const { id, title, request } = plan;
      return click({
        ...send({ type, id }),
        ...{ title, on: onPlan(plan), place: { entry: planEntry(plan) } },
        ...(type === "start" && {
          start: startOf(title, request),
        }),
      });
    },
  };
}
