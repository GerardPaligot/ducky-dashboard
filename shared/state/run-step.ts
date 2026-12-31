import { progressOf } from "../progress.ts";
import { reportLabel } from "../reports.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { agentsOf } from "../workflows-runs.ts";
import { uncorrected } from "../workflows-words.ts";
import { stepWords } from "./design-steps.ts";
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

// The report of a step that checked the tests. It says its number, or that it could not
// check them, also after the other steps.
export function testsOf(
  run: ShownRun,
  step: Step,
  became: ReturnType<typeof stepNow>,
) {
  if (became !== "done" && became !== "review-done") return;
  const report = run.reports?.find((r) => r.id === step.requestId);
  return report?.tests ? report : undefined;
}

// Why a reviewer did not start yet.
function reviewWait({ state }: ShownRun) {
  const queue = state.kind === "waiting" ? state.queue : undefined;
  if (queue?.tool) return "Waiting for the tool";
  if (queue?.account) return "Waiting for the account";
  return ["mac", "project"].includes(queue?.by ?? "")
    ? "Waiting for room"
    : "Waiting to start";
}

// The same in words, for the list of the steps and the service.
export function stepLabel(run: ShownRun, step: Step, data: Snapshot) {
  const became = stepNow(run, step, data);
  const report = testsOf(run, step, became);
  if (report) return reportLabel(report);
  switch (became) {
    case "needs-you":
      return stepWords.you;
    case "nothing":
      return "Nothing to correct";
    case "waiting":
      return "Waiting to start";
    case "silent":
      return "No answer yet";
    case "not-started":
      return "Not started";
    case "asks":
      return "Asks you";
    // Several reviewers work at once, so each one has its own words.
    case "review-working":
      return "Working";
    case "review-done":
      return "Finished";
    case "review-failed":
      return "Failed";
    case "review-unsure":
      return "Check its agent";
    case "review-waiting":
      return reviewWait(run);
  }
  return stepWords[became];
}
