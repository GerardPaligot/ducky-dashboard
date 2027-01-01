import { fixedCriteria } from "../../../shared/final.ts";
import {
  countRows,
  keptRows,
  proofRows,
  toldOf,
} from "../../../shared/proofs.ts";
import { countBugs, reportState } from "../../../shared/reports.ts";
import {
  type LocalReport,
  type TriedBugs,
} from "../../../shared/schema/reports.ts";
import {
  type CheckProof,
  type SentRow,
} from "../../../shared/schema/proofs.ts";
import {
  type ShownRun,
  type StepId,
} from "../../../shared/schema/workflows.ts";

// What the bots of the demo say that they checked, by the ID of their workflow.
export const reports = new Map<string, LocalReport[]>();

// The last list of a final check, in the same way.
export const lists = new Map<string, CheckProof>();

type Said = Pick<
  LocalReport,
  | "at"
  | "checked"
  | "commit"
  | "criteria"
  | "followed"
  | "findings"
  | "notChecked"
  | "notFollowed"
  | "parts"
  | "said"
> & { bugs?: TriedBugs };

// The bots of these steps ended, in the order of the work. One without a text sent nothing.
// "final" is the bot that the final check asked for a proof.
export function withReports(
  run: ShownRun,
  sent: [step: StepId, said?: Said][],
  // The list that the last final check sent back.
  list?: (reports: LocalReport[]) => SentRow[],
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
      told:
        criteria &&
        toldOf(
          criteria,
          criteria.map((c) => c.number),
        ),
    });
    return { ...who, state, commit, findings, tests };
  });
  reports.set(run.id, texts);
  const shown = { ...run, reports: rows };
  const { answer, head, requestId } = run.checks?.at(-1) ?? {};
  if (!list || !answer) return { ...shown, proof: countsOf(shown) };
  lists.set(run.id, {
    ...{ runId: run.id, requestId: requestId!, at: answer.at, commit: head! },
    rows: keptRows(
      list(texts),
      proofRows({ reports: texts, fixed: fixedCriteria(run) }),
    ),
  });
  return { ...shown, proof: countsOf(shown) };
}

// The numbers of its list, as the server counts them.
export function countsOf(run: ShownRun) {
  const last = lists.get(run.id);
  const { rows } = proofRows({
    ...{ reports: reports.get(run.id) ?? [], last, fixed: fixedCriteria(run) },
  });
  return { ...countRows(rows), commit: last?.commit };
}

// A new final check found nothing new for its commit.
export function keepList(run: ShownRun, head: string, at: string): ShownRun {
  const last = lists.get(run.id);
  if (!last) return run;
  lists.set(run.id, {
    ...{ ...last, at, commit: head },
    rows: last.rows.map((row) =>
      "sameAs" in row || row.state !== "works" || row.why
        ? row
        : { ...row, why: "The commits after it do not change this." },
    ),
  });
  return { ...run, proof: countsOf(run) };
}
