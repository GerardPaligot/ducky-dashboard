import {
  needsOwner,
  progressLabel,
  progressOf,
} from "../../shared/progress.ts";
import { planSummary } from "./planned.ts";
import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { conversationOf } from "./talks.ts";
import { byProgress } from "./work.ts";

export function agentsLine(subject: Subject): Said {
  const { agents, missing, overview, plans } = subject;
  const chief = conversationOf(subject);
  const alone = !agents.length && !missing.length && !plans.length;
  if (alone && !chief) return;
  // While it only waits for a message, it is nobody at work.
  const busy = chief?.talk?.state.kind === "working";
  const said = chief && (busy || alone) ? chief.words : undefined;
  const { left, finished } = byProgress(agents);
  const names = [
    ...left.map(progressLabel),
    ...missing.map((a) =>
      a.status === "failed"
        ? "Did not start"
        : a.status === "pending"
          ? "Starting"
          : a.status === "started"
            ? "Unavailable"
            : "Unconfirmed",
    ),
    ...plans.map((p) => planSummary(p, overview).label),
    ...finished.map(() => "Finished"),
  ];
  return {
    result: [
      ...(said
        ? [
            `Chief of Staff: ${said.label[0].toLowerCase()}${said.label.slice(1)}`,
          ]
        : []),
      ...[...new Set(names)].map((name) => {
        const count = names.filter((n) => n === name).length;
        return count > 1 ? `${name} (${count})` : name;
      }),
    ].join(" · "),
    tone: missing.some((a) => a.status === "failed")
      ? "failed"
      : left.some(needsOwner) ||
          missing.some((a) => a.status === "uncertain") ||
          plans.some((p) => p.state.kind !== "waiting") ||
          said?.tone === "waiting"
        ? "waiting"
        : left.some((a) => progressOf(a).kind === "working")
          ? "running"
          : said?.tone,
  };
}
