import { ArrowRight } from "lucide-react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  doneOf,
  mainPlan,
  phasesOf,
  phaseTone,
  planTitle,
  roadmapsOf,
} from "../lib/steps.ts";
import { roadmapEntry } from "../lib/work.ts";
import { Status } from "./ui.tsx";

// Where the plan of a project is. The tab of the tasks has all of it.
export function PlanCard({ project }: { project: DuckyProject }) {
  const { data, open, pulls } = useDucky();
  const plan = mainPlan(roadmapsOf(project.id, data));
  if (!plan) return null;
  const { title } = planTitle(plan, data);
  const counts = phasesOf(plan, pulls);
  return (
    <section aria-label={title}>
      <h2>
        {title}
        <code>{doneOf(plan)}</code>
        <button
          className="textbtn ml-auto"
          onClick={() => open(roadmapEntry(plan))}
        >
          Open the plan <ArrowRight />
        </button>
      </h2>
      <div className="panel plan-progress">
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
    </section>
  );
}
