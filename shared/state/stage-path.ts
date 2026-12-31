import { hasCode } from "../tasks.ts";
import { askingBlock, placeOf } from "../blocked.ts";
import { completionState, evaluationOf, isDue } from "../completions.ts";
import { mergeRefusal } from "../merge.ts";
import { progressOf } from "../progress.ts";
import { type ShownCompletion } from "../schema/completions.ts";
import { type ShownRun, type StepId } from "../schema/workflows.ts";
import { below } from "../stacks.ts";
import { botsAt, workflowOf } from "../workflows-bots.ts";
import { mergerOf } from "../workflows-deciders.ts";
import { finalAnswer } from "../workflows-runs.ts";
import { stepState } from "../workflows-words.ts";
import { isStep } from "./planned.ts";
import { afterMerge, type Need, type Now } from "./stage-now.ts";
import {
  isLanded,
  live,
  onlyEvaluate,
  starting,
  type Subject,
} from "./stage-subject.ts";

// Where a piece of work is, what it needs from the owner and what its screen says about it.
// No component decides any of this.

// A task that needs no pull request has "work", "final" and "completed", and an idea that a
// bot evaluates has "evaluation" and "completed". Work that stays on
// this Mac has "ended" in place of "merged", and no "pull".
export type PartId =
  | "code"
  | "pull"
  | "review"
  | "final"
  | "merged"
  | "ended"
  | "work"
  | "evaluation"
  | "completed";

export const partTitles: Record<PartId, string> = {
  code: "Code",
  pull: "Pull request",
  review: "Review",
  final: "Final check",
  merged: "Merged",
  ended: "Done",
  work: "Work",
  evaluation: "Evaluation",
  completed: "Completed",
};

// "you" is where the owner has something to do.
export type PartState = "done" | "now" | "you" | "later";

export type Part = { id: PartId; state: PartState };

const partOf: Record<StepId, PartId> = {
  code: "code",
  commit: "code",
  open: "pull",
  conflicts: "pull",
  review: "review",
  fix: "review",
  update: "review",
  final: "final",
};

// The owner can take the question away with Dismiss.
const asks = (run: ShownRun) => !run.seen && finalAnswer(run)?.kind === "asks";

export const isOver = (review?: string) =>
  !!review && !["waiting", "working"].includes(review);

// What became of a step, for the path, for the number of steps that are done and for the
// list of the steps.
export function stepOf(
  run: ShownRun,
  { id, review }: ShownRun["steps"][number],
) {
  if (id === "final" && mergerOf(run)) return "done";
  if (id === "final" && asks(run)) return "asks";
  const block = askingBlock(run)?.block;
  if (block && placeOf(block, !!run.local) === id) return "asks";
  // Whatever became of the task.
  if (review === "skipped") return "skipped";
  if (review === "waiting" && run.state.kind === "stopped") return "next";
  const became = stepState(run, id);
  // Several reviewers work at once, so each one has its own state. The one that finished
  // stays so when the work goes back to an earlier step.
  return review &&
    (["now", "stopped"].includes(became) ||
      (became === "next" && review === "done"))
    ? (`review-${review}` as const)
    : became;
}

export const isDone = (run: ShownRun, step: ShownRun["steps"][number]) =>
  ["done", "skipped", "review-done"].includes(stepOf(run, step));

// The parts in the order of its steps, because a review in Ducky comes before the pull
// request.
function runPath(run: ShownRun): Part[] {
  const { local, state, steps } = run;
  const end: PartId = local?.stays ? "ended" : "merged";
  const ids: PartId[] = [...new Set([...steps.map((s) => partOf[s.id]), end])];
  if (isLanded(run)) return ids.map((id) => ({ id, state: "done" }));
  const at =
    state.kind !== "ready" ? partOf[state.step] : asks(run) ? "final" : end;
  return ids.map((id) => ({
    id,
    state:
      id === at
        ? "now"
        : id !== end &&
            steps.every((s) => partOf[s.id] !== id || isDone(run, s))
          ? "done"
          : "later",
  }));
}

// A task that needs no pull request has a path of its own.
function resultPath(completion: ShownCompletion): Part[] {
  const ids = ["work", "final", "completed"] as const;
  const state = completionState(completion);
  const at =
    completion.unread ||
    ["working", "sent", "back", "question", "silent"].includes(state.kind)
      ? 0
      : ["complete", "approved", "closing"].includes(state.kind)
        ? 2
        : state.kind === "completed"
          ? 3
          : state.kind === "kept"
            ? 2
            : 1;
  // Nothing happens before the day that it waits for.
  const rests = state.kind === "kept" && !isDue(state);
  return ids.map((id, i) => ({
    id,
    state: i < at ? "done" : i === at && !rests ? "now" : "later",
  }));
}

// Nobody checks an evaluation, and only the owner completes its task.
function ideaPath(completion?: ShownCompletion): Part[] {
  const state = completion && completionState(completion);
  const ended = state?.kind === "completed";
  const closes = state?.kind === "approved" || state?.kind === "closing";
  const read = state?.kind === "evaluated" && !!state.left;
  return [
    { id: "evaluation", state: ended || closes || read ? "done" : "now" },
    { id: "completed", state: ended ? "done" : closes ? "now" : "later" },
  ];
}

const endPath = (completion: ShownCompletion, subject: Subject) =>
  evaluationOf(completion) ||
  onlyEvaluate(subject, (a) => a.requestId === completion.id)
    ? ideaPath(completion)
    : resultPath(completion);

// Without a workflow, only its agents and its pull requests say it.
function plainPath(subject: Subject, now: Now): Part[] {
  const { agents, overview, plans, project, prs, view } = subject;
  const stays = !!project && !hasCode(project);
  const planned = plans.find((p) => !isStep(p));
  const asked = planned && !isStep(planned) && planned.request.workflow;
  const saved =
    project && workflowOf(overview.workflows?.saved, project.sourceId);
  // The code comes after its design.
  const started =
    now.kind !== "design" && (agents.length > 0 || prs.length > 0);
  // Once it started, the workflow of the project has no part in it.
  const on = !started && saved?.on ? saved : undefined;
  const place = overview.workflows?.places?.find(
    (p) => p.sourceId === project?.sourceId,
  );
  const next = asked
    ? { local: !!asked.local, review: !!asked.review, final: !!asked.final }
    : on
      ? {
          local: place?.in === "ducky",
          review: botsAt("review", on, overview.bots).length > 0,
          final: botsAt("final", on, overview.bots).length > 0,
        }
      : { local: false, review: !stays, final: false };
  const review: PartId[] = next.review ? ["review"] : [];
  const pull: PartId[] = stays ? [] : ["pull"];
  const ids: PartId[] = [
    "code",
    ...(next.local ? [...review, ...pull] : [...pull, ...review]),
    ...(next.final ? ["final" as const] : []),
    stays ? "ended" : "merged",
  ];
  const pr = now.kind === "pull" ? now.pr : prs[0];
  const at: PartId | undefined =
    now.kind === "design"
      ? undefined
      : pr
        ? pr.draft || pr.conflicts || pr.ci === "failed" || pr.ci === "pending"
          ? "pull"
          : mergeRefusal(pr, below(pr, view.prs))
            ? "review"
            : "merged"
        : now.kind === "start" || !(agents.length || starting(subject).length)
          ? undefined
          : "code";
  const index = at ? Math.max(0, ids.indexOf(at)) : -1;
  return ids.map((id, i) => ({
    id,
    state: i < index ? "done" : i === index ? "now" : "later",
  }));
}

// Where a need is. Undefined for the part where the work is.
function placeOfNeed(now: Now, subject: Subject): PartId | undefined {
  switch (now.kind) {
    case "run": {
      const block = askingBlock(now.run)?.block;
      return block && partOf[placeOf(block, !!now.run.local)];
    }
    case "agent":
      return progressOf(now.agent).kind === "not-pushed" ? "pull" : undefined;
    case "pull": {
      const { view } = subject;
      const { pr } = now;
      return pr.ci === "failed" || pr.conflicts
        ? "pull"
        : mergeRefusal(pr, below(pr, view.prs))
          ? "review"
          : "merged";
    }
    default:
      return;
  }
}

// Undefined when Ducky would have to guess.
export function pathOf(
  all: Subject,
  now: Now,
  need?: Need,
): Part[] | undefined {
  const rest = afterMerge(all);
  const isNew =
    now.kind === "agent"
      ? rest.agents.includes(now.agent)
      : now.kind === "pull"
        ? rest.prs.includes(now.pr)
        : now.kind !== "run";
  const subject = isNew ? rest : all;
  const run = live(subject);
  const { completion } = subject;
  if (
    now.kind === "completed" &&
    completion?.events.at(-1)?.kind === "completed"
  )
    return endPath(completion, subject);
  if (!run && (subject.task?.completed || now.kind === "unread")) return;
  // Its pull request is not open any more, and nobody knows if it was merged.
  const { agents, prs } = subject;
  if (
    !run &&
    !prs.length &&
    ["agents", "start"].includes(now.kind) &&
    agents.some((a) => a.prNumber) &&
    !agents.some((a) => progressOf(a).kind === "working") &&
    !starting(subject).length
  )
    return;
  const parts =
    now.kind === "result"
      ? endPath(now.completion, subject)
      : run
        ? runPath(run)
        : now.kind === "agents" &&
            !prs.length &&
            onlyEvaluate(subject, ({ agentId }) =>
              now.agents.some((a) => a.id === agentId),
            )
          ? ideaPath()
          : plainPath(subject, now);
  // What is left to try after a merge changes nothing about the merge.
  if (!need || (run && isLanded(run))) return parts;
  const at = parts.find((p) => p.state === "now")?.id;
  const wanted = placeOfNeed(now, subject);
  const place = parts.some((p) => p.id === wanted)
    ? wanted
    : (at ?? parts[0].id);
  return parts.map(({ id, state }) => ({
    id,
    state:
      id === place
        ? "you"
        : // Only one of them is where the owner looks.
          state === "now" && run?.state.kind !== "waiting"
          ? "later"
          : state,
  }));
}
