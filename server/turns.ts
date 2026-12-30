// Where a workflow is, in a few words.
import { codeName } from "../services/index.ts";
import { type ComputerId } from "../shared/places.ts";
import { type BlockedStep } from "../shared/schema/blocks.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import {
  type Facts,
  type Next,
  type Review,
  type Stopped,
  type Turn,
  type Waiting,
} from "./workflows-types.ts";

export const wait = (step: StepId, note?: string, you?: true): Waiting => ({
  ...{ kind: "waiting", step, note },
  ...(you && { you }),
});

export const stop = (step: StepId, reason: string): Stopped => ({
  ...{ kind: "stopped", step, reason },
});

// Whether an agent can still do something in this turn. Its tool can hide it for a moment.
export const isAtWork = (turn: Turn) =>
  turn.kind === "working" ||
  (turn.kind === "unsure" && !turn.rested) ||
  (turn.kind === "lost" && !!turn.hidden && !turn.gone);

// Nothing could be checked, so what waits for the owner still does.
export const still = (
  { state }: Pick<Run, "state">,
  step: StepId,
  note?: string,
  // The computer that does not answer.
  away?: ComputerId,
): Waiting => ({
  ...wait(
    step,
    note,
    state.kind === "waiting" && state.step === step ? state.you : undefined,
  ),
  ...(away && { away }),
});

// What a step waits for or stops with, when its agent failed or ended its turn as it should.
// Not when it was stopped, or when nobody can tell.
export const blockedAt = <T extends Next>(
  step: BlockedStep,
  turn: Turn,
  next: T,
): T => (canGoOn(turn) ? { ...next, blocked: step } : next);

export const hasFailed = (turn: Turn) => turn.kind === "lost" && !!turn.failed;

// Whether its agent is there, at rest, and nobody stopped it.
export const canGoOn = (turn: Turn) => turn.kind === "done" || hasFailed(turn);

// Why nothing about the pull requests is known now.
export const noCode = `Ducky cannot check ${codeName()}.`;

export const git = "Ducky cannot check Git.";

// Its project cannot be used now. Nothing of the workflow is lost meanwhile.
export const withoutProject = (
  run: Pick<Run, "state">,
  step: StepId,
  kind: "silent" | "checking" | "missing",
  reason: string,
  away?: ComputerId,
): Waiting =>
  kind === "silent"
    ? still(run, step, reason, away)
    : {
        ...still(
          run,
          step,
          reason +
            (kind === "checking"
              ? " Ducky checks again, then the workflow continues by itself."
              : " Then the workflow continues by itself."),
        ),
        project: kind,
      };

export const isStarted = ({ turn }: Review) => turn.kind !== "none";

export const hasEnded = ({ kind }: Turn) =>
  kind === "done" || kind === "unsure";

// What still holds the reviewers that were started. Undefined once they all ended.
export function reviewing(run: Run, reviews: Review[]) {
  const held = reviews.flatMap(({ name, requestId, turn }) => {
    const found = pending(run, "review", turn);
    if (!found) return [];
    const next = { ...found, launch: requestId };
    // A tool that does not answer is not about this reviewer.
    if (
      next.kind === "waiting" &&
      (!next.note || "unread" in turn || "hidden" in turn)
    )
      return next;
    return next.kind === "waiting"
      ? { ...next, note: `${name}: ${next.note}` }
      : { ...next, reason: `${name}: ${next.reason}` };
  });
  const waiting = held.filter((next) => next.kind === "waiting");
  return (
    held.find((next) => next.kind === "stopped") ??
    // The owner is asked only when no other reviewer goes on.
    waiting.find((next) => !next.you && next.note) ??
    waiting.find((next) => !next.you) ??
    waiting[0]
  );
}

// What a late reviewer waits for, so that it reads a commit that stays.
export function beforeLate(
  run: Run,
  { fixing, turns }: Facts,
): Next | undefined {
  const step = "review";
  for (const [turn, does] of [
    [turns.fix, "fixes the findings"],
    [turns.code, "wrote the code"],
    [turns.final, "does the final check"],
  ] as const) {
    if (turn.kind === "working" && turn.away)
      return still(run, step, turn.note, turn.away);
    if (turn.kind === "working")
      return wait(
        step,
        turn.unread ? turn.note : `The agent that ${does} is working.`,
      );
    if (turn.kind === "lost" && turn.hidden && !turn.gone)
      return withoutProject(run, step, turn.hidden.kind, turn.hidden.reason);
  }
  if (fixing) return wait(step, "An agent is fixing this pull request.");
  // It ended before, and its agent can do other work since.
  if (turns.fix.kind === "none" || run.done?.includes("fix")) return;
  return (
    pending(run, "fix", turns.fix) ??
    ("rested" in turns.fix && !turns.fix.rested ? wait(step) : undefined)
  );
}

// What still holds a step whose agent was started. Undefined once it ended. `of` is the step
// that its agent does, when the task shows another one.
export function pending(
  run: Run,
  step: StepId,
  turn: Turn,
  of: BlockedStep = step,
) {
  const { state } = run;
  if (turn.kind === "working") {
    // A draft waits for the owner in the step before.
    if (turn.unread)
      return still(
        run,
        state.kind === "waiting" ? state.step : step,
        ...([turn.note, turn.away] as const),
      );
    const next = wait(step, turn.note);
    // The questions of a reviewer inside its turn stay with the owner.
    return turn.asks && of !== "review" ? { ...next, blocked: of } : next;
  }
  if (turn.kind === "lost")
    return turn.hidden
      ? withoutProject(run, step, turn.hidden.kind, turn.hidden.reason)
      : blockedAt(of, turn, stop(step, turn.reason));
  if (turn.kind === "unsure")
    return turn.rested
      ? wait(step, turn.note, true)
      : still(run, step, turn.note);
}
