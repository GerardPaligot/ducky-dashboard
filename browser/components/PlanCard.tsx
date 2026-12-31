import { ArrowRight } from "lucide-react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  doneOf,
  mainPlan,
  planTitle,
  roadmapsOf,
} from "../../shared/state/steps.ts";
import { planLines } from "../../shared/state/plans-between.ts";
import { roadmapEntry } from "../../shared/state/work.ts";
import { PlanLines } from "./PlanLines.tsx";
import { PlanProgress } from "./PlanProgress.tsx";

// Where the plans of a project are. The tab of the tasks has all of them.
export function PlanCard({ project }: { project: DuckyProject }) {
  const { data, open } = useDucky();
  const lines = planLines(project.id, data);
  if (lines.length > 1)
    return (
      <PlanLines
        lines={lines}
        choose={({ plans: [plan] }) => open(roadmapEntry(plan))}
      />
    );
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
