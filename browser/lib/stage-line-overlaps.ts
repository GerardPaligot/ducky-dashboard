import { overlapLabel, overlapsOf } from "./overlaps.ts";
import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { prEntry, taskEntry } from "./work.ts";

// The work whose files can be the same as those of others.
export const workOf = ({ prs, task }: Subject) =>
  task ? taskEntry(task) : prs[0] && prEntry(prs[0]);

export function overlapsLine(subject: Subject): Said {
  const entry = workOf(subject);
  const all = entry ? overlapsOf(entry, subject.view) : [];
  if (!all.length) return;
  const label = overlapLabel(entry!, subject.view);
  // It never needs the owner, so it has the color of a fact.
  if (label) return { result: label, tone: "blue" };
  return {
    result: all.some((o) => o.result.kind === "failed")
      ? "Not compared"
      : "No conflict",
  };
}
