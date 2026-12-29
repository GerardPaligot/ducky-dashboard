import { kindsLine } from "../../shared/finding-kinds.ts";
import { toReadOf } from "../../shared/improvements.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { unresolvedLabel } from "./labels.ts";
import { counted, joined, type Said } from "./stage-line.ts";
import { isOver } from "./stage-path.ts";
import { type Subject } from "./stage-subject.ts";
import { findingOf, unhandled, unhandledLabel } from "./work.ts";

// The commit that the work has now, if the page knows it.
export const lastCommitOf = ({ prs, run }: Subject) => {
  const { checks, local, pull } = run ?? {};
  const pr = prs.find((p) => p.url.toLowerCase() === pull?.url.toLowerCase());
  if (pr?.headRefOid) return pr.headRefOid;
  // Without an open pull request, the last check knows it. After a message to an agent or a
  // new commit, only the next check does.
  const check = checks?.at(-1);
  if (check)
    return check.events.some((e) => e.kind === "sent" || e.kind === "outdated")
      ? undefined
      : check.head;
  return pull || local?.sends.length ? undefined : local?.commit;
};

// What was corrected and what is to read, by kind. Empty for findings from before the kinds.
export function kindsOf(run: ShownRun) {
  const { local, result } = run;
  const fixed = local
    ? {
        ...{ bug: local.fixedBugs, test: local.fixedTests },
        improvement: local.fixedImprovements,
      }
    : (result?.fixedKinds ?? { bug: 0, test: 0, improvement: 0 });
  return kindsLine(fixed, toReadOf(run));
}

export function commentsLine({ overview, prs, run }: Subject): Said {
  const { local, steps = [] } = run ?? {};
  const reviewed = steps.some((s) => s.review === "done");
  const ended = steps.some((s) => isOver(s.review) && s.review !== "skipped");
  const kinds = run && kindsOf(run);
  const parts = [
    kinds,
    ...(local && (local.found || ended)
      ? [
          local.found
            ? !kinds && counted(local.found, "finding")
            : reviewed
              ? "Nothing found"
              : "No review yet",
          !!local.open && `${local.open} without an answer`,
          !!local.secrets && counted(local.secrets, "secret") + " to replace",
        ]
      : []),
    ...prs.flatMap((pr) => {
      const finding = findingOf(pr, overview);
      const state = finding?.sent?.state;
      return [
        state === "nothing" && unhandledLabel,
        state === "working" && "Fixing the findings",
        state === "uncertain" && "Not confirmed",
        !!finding?.open.length &&
          counted(finding.open.length, "robot comment") + " open",
        finding && !finding.open.length && "Robot comments resolved",
        !!pr.unresolved && unresolvedLabel(pr),
      ];
    }),
  ];
  const result = joined(parts);
  if (!result) return;
  const waits =
    !!local?.open ||
    !!local?.secrets ||
    prs.some((pr) => unhandled(pr, overview));
  return { result, tone: waits ? "waiting" : undefined };
}
