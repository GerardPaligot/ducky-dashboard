import { progressOf } from "../progress.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { agentsOf } from "../workflows-runs.ts";
import { uncorrected } from "../workflows-words.ts";
import { fixingOf } from "./fixing.ts";
import { stepOf } from "./stage-path.ts";

type Step = ShownRun["steps"][number];

// What the workflow alone says about a step.
export function runStepOf(run: ShownRun, step: Step) {
  const { local, state } = run;
  const became = stepOf(run, step);
  // A review in Ducky waits for the owner at this step.
  if (local && became === "now" && state.kind === "waiting" && state.you)
    return "needs-you";
  return state.kind === "stopped" && became === "next" ? "not-started" : became;
}

// What a step of a workflow does now, with what its agents say. The list of the steps and
// the service both read it. `data` is the overview.
export function stepNow(run: ShownRun, step: Step, data: Snapshot) {
  const ids = agentsOf({ steps: [step] }, data.assignments);
  if (
    data.agents.some((a) => ids.has(a.id) && progressOf(a).kind === "needs-you")
  )
    return "needs-you";
  if (step.id === "fix") {
    if (uncorrected(run)) return "nothing";
    const corrections = fixingOf(run, data)?.kind;
    if (corrections === "waiting" || corrections === "silent")
      return corrections;
  }
  return runStepOf(run, step);
}
