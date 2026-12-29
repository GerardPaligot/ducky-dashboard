import { handlesConflicts } from "../../shared/workflows-conflicts.ts";
import { codePlaces, emptyLabel, reviewLabel } from "./labels.ts";
import { joined, type Said } from "./stage-line.ts";
import { isLanded, type Subject, unreadPulls } from "./stage-subject.ts";
import { fixOf } from "./work.ts";

export function pullsLine(subject: Subject): Said {
  const { overview, prs, run, view } = subject;
  const unread = unreadPulls(subject);
  const { pull } = run ?? {};
  if (!prs.length && !pull && !unread) return;
  const stuck = prs.filter((p) => p.conflicts);
  const states = stuck.map((p) =>
    fixOf(p, overview)?.state === "fixing"
      ? "Fixing conflicts"
      : handlesConflicts(p, overview)
        ? "Its workflow fixes the conflicts"
        : "Conflicts",
  );
  const [first] = prs;
  const ended =
    !prs.length &&
    pull &&
    `#${pull.number}` + (run && isLanded(run) ? " merged" : "");
  return {
    result: joined([
      ...(prs.length === 1
        ? [
            `#${first.number}`,
            ...states,
            first.ci && "CI " + first.ci,
            first.draft ? "Draft" : reviewLabel[first.review],
          ]
        : prs.length
          ? [
              prs.length + " open",
              ...states,
              prs.some((p) => p.ci === "failed") && "CI failed",
            ]
          : [ended]),
      unread && emptyLabel("", view, ...codePlaces()).replace(/\.$/, ""),
    ]),
    tone:
      unread || prs.some((p) => p.ci === "failed")
        ? "failed"
        : states.includes("Conflicts")
          ? "waiting"
          : undefined,
  };
}
