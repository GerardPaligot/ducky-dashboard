import { ArrowRight } from "lucide-react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  doneOf,
  mainPlan,
  planTitle,
  roadmapsOf,
} from "../../shared/state/steps.ts";
import { roadmapEntry } from "../../shared/state/work.ts";
import { PlanProgress } from "./PlanProgress.tsx";

// Where the plan of a project is. The tab of the tasks has all of it.
export function PlanCard({ project }: { project: DuckyProject }) {
  const { data, open } = useDucky();
  const plan = mainPlan(roadmapsOf(project.id, data));
  if (!plan) return null;
  const { title } = planTitle(plan, data);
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
      <div className="panel">
        <PlanProgress plan={plan} />
      </div>
    </section>
  );
}
