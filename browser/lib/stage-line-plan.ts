import { needsOwner } from "../../shared/roadmaps.ts";
import { joined, type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { nowOfStep } from "./step-row.ts";
import { namesOf, planTitle, stepOfWork } from "./steps.ts";

// The step of a plan that this task is.
export function planLine({ overview, run, taskId, view }: Subject): Said {
  const found = stepOfWork({ taskId, workId: run?.id }, overview);
  if (!found) return;
  const { number, plan, step } = found;
  const runs = plan.state.kind === "running";
  const pulls = [...view.prs, ...overview.prs];
  const { text } = nowOfStep(step, plan, namesOf(plan.steps), overview, pulls);
  return {
    result: joined([
      `Step ${number} of ${plan.steps.length}`,
      runs ? text : planTitle(plan, overview).title,
    ]),
    tone: runs && needsOwner(step.state) ? "waiting" : undefined,
  };
}
