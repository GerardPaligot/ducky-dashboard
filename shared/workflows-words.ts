import { askingBlock, isLooked, restarting } from "./blocked.ts";
import { askOf, checkState, lastCheck } from "./final.ts";
import { toReadLine } from "./finding-kinds.ts";
import { toReadOf } from "./improvements.ts";
import { hereOn } from "./places.ts";
import { lookingNote, type BlockedStep } from "./schema/blocks.ts";
import { type Check } from "./schema/checks.ts";
import { type ShownRun, type StepId } from "./schema/workflows.ts";
import { mergerOf } from "./workflows-deciders.ts";
import { finalAnswer } from "./workflows-runs.ts";

export const stepNames: Record<StepId, string> = {
  code: "Write the code",
  commit: "Commit the work",
  update: "Get the merged code",
  open: "Open the pull request",
  review: "Review it",
  fix: "Fix the findings",
  final: "Final check",
  conflicts: "Fix the conflicts",
};

// Where an agent stopped, also before the workflow.
export const blockedNames: Record<BlockedStep, string> = {
  ...stepNames,
  design: "Write the design",
};

// What a restore says about the steps that it holds back.
export const restoredReason = (steps: StepId[]) =>
  `Ducky was restored from a copy, and cannot tell if it already asked for this. It did not continue: ${steps.map((id) => `“${stepNames[id]}”`).join(", ")}.`;

export const authorName = "The bot that wrote the code";

export const runItem = (id: string) => "Workflow:" + id;

// Why a workflow is over. The page also reads it.
export const pullMerged = "The pull request was merged.";

// Why nobody corrects the findings of a review that has only improvements to read.
export function uncorrected(run: ShownRun) {
  const count = toReadOf(run);
  const state = stepState(run, "fix");
  const { local } = run;
  // In Ducky, the work can still wait for its pull request.
  const past =
    state === "done" && !!local && !local.sends.length && !local.open;
  return count && (state === "skipped" || past)
    ? { label: "Nothing to correct", detail: toReadLine(count) }
    : undefined;
}

const findings = (count: number) =>
  `${count} ${count === 1 ? "finding stays" : "findings stay"} open`;

// Whether its bots work on it in Ducky, and the code service has nothing of it yet.
export const isReviewedHere = ({
  local,
  pull,
  state,
}: Pick<ShownRun, "local" | "pull" | "state">) =>
  !!local &&
  !pull &&
  state.kind === "waiting" &&
  ["commit", "review", "fix", "update", "open"].includes(state.step);

// `on` is the name of another computer.
export const reviewedHereNote = (on?: string) => `In review on ${hereOn(on)}`;

// The end of a task without a code service, and how it ended since.
export const finishedHere = (on?: string) =>
  `Finished on ${hereOn(on)}` as const;

export const endedAs = {
  you: "You said that it is done.",
  branch: "The default branch has this work.",
} as const;

// What to say about a workflow, in a list and on its task.
export function runLabel(run: ShownRun): {
  tone: string;
  label: string;
  detail?: string;
} {
  const { state, steps, pull, checks } = run;
  const by = mergerOf(run);
  const { done, stays } = run.local ?? {};
  const toRead = toReadOf(run);
  const reading = !!toRead && toReadLine(toRead) + ".";
  if (done) return { tone: "passed", label: "Done", detail: endedAs[done.by] };
  // It is over, and not stopped.
  if (by)
    return {
      tone: "passed",
      label: by === "ducky" ? "Merged by Ducky" : "Merged by you",
      detail: lastCheck(run)?.answer?.reason,
    };
  switch (state.kind) {
    case "ready": {
      const answer = finalAnswer(run);
      if (stays && answer?.kind !== "asks")
        return {
          tone: "passed",
          label: finishedHere(run.on),
          detail: [
            answer?.reason,
            state.open && findings(state.open) + ".",
            reading,
            state.note,
            "No CI.",
          ]
            .filter(Boolean)
            .join(" "),
        };
      if (answer?.kind === "asks")
        return {
          tone: "waiting",
          label: "Needs you",
          detail: answer.question ?? answer.reason,
        };
      if (answer)
        return {
          tone: "passed",
          label: "Ready to merge",
          detail: answer.reason,
        };
      return {
        tone: "passed",
        label: "Ready for you",
        detail:
          [
            state.open === undefined
              ? ""
              : state.open
                ? findings(state.open) + "."
                : "No finding is open.",
            reading,
            state.note,
            state.solved &&
              (steps.some((s) => s.id === "review")
                ? "Conflicts were solved after the review."
                : "Its conflicts were solved."),
          ]
            .filter(Boolean)
            .join(" ") || undefined,
      };
    }
    case "stopped":
      return {
        tone: "waiting",
        label: "Workflow stopped",
        detail: state.reason,
      };
    case "waiting": {
      const last = lastCheck({ checks });
      const checking = last && checkState(last).kind;
      const at = {
        code: "Writing the code",
        commit: "Committing the work",
        update:
          run.stack && !run.stack.merged
            ? // A note says what it waits for.
              `${state.note ? "Waiting for the merge of" : "Getting the code of"} #${run.stack.number}`
            : "Getting the merged code",
        open: "Opening the pull request",
        review: run.local?.correcting
          ? "Reviewing and fixing the findings"
          : pull
            ? `Reviewing #${pull.number}`
            : "Reviewing",
        fix: "Fixing the findings",
        final:
          checking === "sent"
            ? isAsked(last!)
              ? "Asking a reviewer"
              : "Finishing the work"
            : checking === "merge" || checking === "merging"
              ? // Ducky merges nothing there.
                run.local?.stays
                ? "Finishing the work"
                : "Merging"
              : "Final check",
        conflicts: "Fixing conflicts",
      }[state.step];
      if (state.project === "checking")
        return {
          tone: "running",
          label: "Checking its project again",
          detail: state.note,
        };
      const asks = askingBlock(run)?.asks;
      if (asks)
        return {
          ...{ tone: "waiting", label: "Needs you" },
          detail: asks.question ?? asks.reason,
        };
      if (isLooked(run))
        return { tone: "running", label: lookingNote, detail: state.note };
      const again = restarting(run)
        ? "Its agent failed or ended too early, so Ducky started it again."
        : undefined;
      const needsOwner = state.you || state.project;
      const here = isReviewedHere(run);
      return {
        tone: needsOwner ? "waiting" : "running",
        label: needsOwner
          ? "Waits for you"
          : here
            ? reviewedHereNote(run.on)
            : at,
        detail: state.note ?? again ?? (here ? at + "." : undefined),
      };
    }
  }
}

// Whether its agent only looks for a proof. A text of the owner is other work.
const isAsked = (check: Check) => {
  const state = checkState(check);
  return !!askOf(check) && state.kind === "sent" && state.text === undefined;
};

// What each step of a workflow became.
export function stepState(run: ShownRun, id: StepId) {
  const { local, result, state, steps } = run;
  if (id === "final" && state.kind !== "ready") {
    if (state.step !== "final") return "next";
    // The owner ended work that was ready, so its last check has an answer.
    if (local?.done && lastCheck(run)?.answer) return "done";
    return state.kind === "stopped" ? "stopped" : "now";
  }
  if (state.kind === "ready" || result) {
    const { fixed } = state.kind === "ready" ? state : result!;
    // Without a finding, nobody had to fix anything.
    return id === "fix" && !fixed ? "skipped" : "done";
  }
  // The owner can open the pull request during the review.
  if (id === "open" && run.local && run.pull) return "done";
  // In Ducky, the first findings can go out before the last reviewer ended.
  if (
    id === "fix" &&
    state.kind === "waiting" &&
    state.step === "review" &&
    local?.sends.length
  )
    return local.correcting ? "now" : local.queued ? "next" : "done";
  const place = steps.findIndex((s) => s.id === id);
  // A reviewer started after the fix, so it does not come again.
  const { earlier } = steps[place] ?? {};
  if (earlier && state.step !== "fix") return earlier;
  // They are solved before the review starts.
  if (state.step === "conflicts")
    return run.local || ["code", "open"].includes(id) ? "done" : "next";
  const own = steps.findIndex((s) => s.id === state.step);
  // When nobody fixes the findings, that step is not in the list. It follows the review.
  const at =
    own < 0 && state.step === "fix"
      ? steps.findLastIndex((s) => s.id === "review") + 0.5
      : own;
  if (place < at) return "done";
  if (place > at) return "next";
  return state.kind === "stopped" ? "stopped" : "now";
}
