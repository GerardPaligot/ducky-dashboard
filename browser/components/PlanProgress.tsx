import { type ShownRoadmap } from "../../shared/schema/roadmaps.ts";
import { useDucky } from "../lib/ducky.ts";
import { phasesOf, phaseTone } from "../../shared/state/steps.ts";
import { Status } from "./ui.tsx";

// How far a plan is: one part of the bar for each step, and the same in numbers.
export function PlanProgress({ plan }: { plan: ShownRoadmap }) {
  const { pulls } = useDucky();
  const counts = phasesOf(plan, pulls);
  return (
    <div className="plan-progress">
      <div
        className="plan-bar"
        role="img"
        aria-label={counts.map(({ text }) => text).join(", ")}
      >
        {plan.steps.map((step) => (
          <i key={step.key} className={phaseTone(step, plan, pulls)} />
        ))}
      </div>
      <p>
        {counts.map(({ text, tone }) => (
          <Status key={text} tone={tone}>
            {text}
          </Status>
        ))}
      </p>
    </div>
  );
}
