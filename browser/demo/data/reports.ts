import { countBugs, reportState } from "../../../shared/reports.ts";
import {
  type LocalReport,
  type TriedBugs,
} from "../../../shared/schema/reports.ts";
import {
  type ShownRun,
  type StepId,
} from "../../../shared/schema/workflows.ts";

// What the bots of the demo say that they checked, by the ID of their workflow.
export const reports = new Map<string, LocalReport[]>();

type Said = Pick<
  LocalReport,
  | "at"
  | "checked"
  | "commit"
  | "criteria"
  | "findings"
  | "notChecked"
  | "parts"
  | "said"
> & { bugs?: TriedBugs };

// The bots of these steps ended, in the order of the work. One without a text sent nothing.
// "final" is the bot that the final check asked for a proof.
export function withReports(
  run: ShownRun,
  sent: [step: StepId, said?: Said][],
): ShownRun {
  const texts: LocalReport[] = [];
  // Several reviewers have the same step.
  const left = [...run.steps];
  const rows = sent.map(([id, said]) => {
    const at = left.findIndex((s) => s.id === id);
    const [step] = left.splice(at, 1);
    const asked = run.checks
      ?.flatMap((c) => c.events)
      .find((e) => e.kind === "sent");
    const reviewer = run.steps.find((s) => s.id === "review")!;
    const { by, requestId, use } =
      id === "final" ? { ...reviewer, requestId: asked!.requestId } : step;
    const who = {
      id: requestId!,
      by: by === "author" ? run.botId : by,
      use: use ?? (id === "fix" ? "findings-fixer" : "auto"),
    };
    if (!said) return { ...who, state: "missing" as const };
    const { bugs, ...others } = said;
    const { checked = [], commit, criteria, findings } = others;
    const { notChecked = [] } = others;
    const state = reportState({ bugs, checked, criteria, notChecked });
    const tests = bugs && countBugs(bugs);
    texts.push({
      ...{ ...others, id: who.id, runId: run.id, botId: who.by },
      ...{ profile: who.use, state, tests, bugs: bugs?.tried },
    });
    return { ...who, state, commit, findings, tests };
  });
  reports.set(run.id, texts);
  return { ...run, reports: rows };
}
