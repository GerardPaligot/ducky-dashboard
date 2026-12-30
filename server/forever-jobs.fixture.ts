// What each agent of the world of `forever.fixture.ts` was started for, and whether how it
// ended still says something.
import { openBlock } from "../shared/blocked.ts";
import { askOf, checkState, lastCheck } from "../shared/final.ts";
import { fixOf } from "../shared/improvements.ts";
import { openChoice } from "../shared/reviewer-choice.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { now, type Row } from "./forever.fixture.ts";

export type Job =
  | "code"
  | "commit"
  | "open"
  | "review"
  | "fix"
  | "conflicts"
  | "update"
  // The final check, who got the work back from it, and who looks for a proof.
  | "check"
  | "fixing"
  | "proof"
  // The Chief of Staff, who looks at a blocked agent, or reads the task first.
  | "look"
  | "talk"
  // It chooses the reviewers.
  | "choose";

// What this launch or message asks for. Undefined for one that something else replaced.
export function jobOf(run: Run, id: string): Job | undefined {
  const { blocks = [], checks = [], early, improved = [], local, next } = run;
  const has = (list?: { requestId: string }[]) =>
    list?.some((l) => l.requestId === id);
  if (id === run.id) return "code";
  if (id === next.local?.requestId) return "commit";
  if (id === next.open?.requestId) return "open";
  if (has(next.review)) return "review";
  if (id === next.fix?.requestId || has(improved) || has(local?.sends))
    return "fix";
  if (next.conflicts?.requestIds.includes(id)) return "conflicts";
  if (has(early?.sends)) return "update";
  for (const check of checks) {
    if (check.requestId === id) return "check";
    for (const e of check.events)
      if (e.kind === "sent" && e.requestId === id)
        return askOf(check) && e.text === undefined ? "proof" : "fixing";
  }
  for (const { events, id: look, step } of blocks) {
    if (look === id) return "look";
    if (events.some((e) => e.kind === "sent" && e.requestId === id))
      return step === "final" ? "fixing" : step === "design" ? "code" : step;
  }
  if (run.choices?.some((c) => c.id === id)) return "choose";
  return now().talks.some((t) => t.id === id) ? "talk" : undefined;
}

// The launches that still say something about where the workflow is.
export function isOpen(run: Run, id: string) {
  const { blocks = [], early, local, next } = run;
  const job = jobOf(run, id);
  if (!job || job === "talk") return !!job;
  // How the blocked agent ended after its last message says how its step did, until the
  // final check sends the work back once more.
  const block = blocks.at(-1);
  const sent = lastCheck(run)?.events.findLast((e) => e.kind === "sent");
  if (block?.events.some((e) => "requestId" in e && e.requestId === id))
    return job !== "fixing" || (!!sent && sent.at <= block.at);
  if (job === "choose") return openChoice(run)?.id === id;
  if (job === "look") return openBlock(run)?.block.id === id;
  if (job === "check") return lastCheck(run)?.requestId === id;
  if (job === "fixing" || job === "proof") return sent?.requestId === id;
  if (job === "review" || job === "commit" || job === "open" || job === "code")
    return true;
  if (job === "fix")
    return id === (next.local ? local?.sends?.at(-1)?.requestId : fixOf(run));
  if (job === "update") return early?.sends?.at(-1)?.requestId === id;
  const launched = next.conflicts?.requestIds.filter((r) =>
    now().launches.some((l) => l.requestId === r),
  );
  return launched?.at(-1) === id;
}

// Whether the workflow remembers already how the agent of this launch ended.
export function isTold(run: Run, id: string) {
  const job = jobOf(run, id);
  // It ended, and the pull request or the commit that it was asked for is not there. The step
  // that it is blocked at can also come after the one that ended.
  if (
    (job === "open" && !now().pull) ||
    (job === "commit" && !run.local?.commit) ||
    (job === "code" && !now().pull)
  )
    return false;
  const last = lastCheck(run);
  const kind = last && checkState(last).kind;
  const fixes = now().launches.filter((l) =>
    run.next.conflicts?.requestIds.includes(l.requestId),
  );
  return (
    job === "talk" ||
    job === "proof" ||
    (job === "review" && !!run.reviews?.[id]) ||
    (job === "check" && kind !== "checking") ||
    (job === "fixing" && kind !== "sent") ||
    (job === "conflicts" && (run.settled ?? 0) >= fixes.length) ||
    !!run.done?.includes(job as StepId)
  );
}

export const isWorking = ({ status }: Row) =>
  ["running", "waiting"].includes(status);
