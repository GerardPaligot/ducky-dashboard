import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { resumedState } from "../../shared/workflows-runs.ts";

// What a click on the findings of a task changes, before Ducky answers with the next snapshot.
export function withFindings(
  run: ShownRun,
  request: Extract<WorkflowRequest, { type: "improve" | "replaced" }>,
): ShownRun {
  const { local } = run;
  if (request.type === "replaced")
    return local
      ? { ...run, local: { ...local, secrets: local.secrets - 1 } }
      : run;
  const { findings } = request;
  const { length } = findings;
  if (local) {
    const [open, toRead] = [local.open + length, local.toRead - length];
    return { ...run, seen: undefined, local: { ...local, open, toRead } };
  }
  const asked = {
    ...{ requestId: crypto.randomUUID(), at: new Date().toISOString() },
    findings,
  };
  return {
    ...{ ...run, seen: undefined, state: resumedState("fix") },
    improved: [...(run.improved ?? []), asked],
  };
}
