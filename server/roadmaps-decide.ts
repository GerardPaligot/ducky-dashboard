import { type Step, type StepState } from "../shared/schema/roadmaps.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { finalAnswer } from "../shared/workflows-runs.ts";
import { type endOf } from "./completions-end.ts";
import { agentHours, whyOverdue } from "./overdue.ts";
import { type Turn } from "./workflows-types.ts";

// What is true about a step of a plan whose agent started.
export type StepFacts = {
  now: number;
  // Since when its agent works without the owner.
  startedAt: number;
  // Its agent waits for the owner in its tool.
  waitsForYou?: boolean;
  step: Pick<Step, "finished" | "pull" | "state">;
  turn: Turn;
  // What its agent said itself.
  ending: ReturnType<typeof endOf>;
  // An agent that ended with a question did not finish.
  wasAsked: boolean;
  run?: Run;
  // Its work stays on this Mac: whether the owner merged its branch.
  here?: "open" | "done";
  // Whether a step that did not start waits for this one, and until when.
  waited: { finished: boolean; merged: boolean };
  // The same for the merge, with the steps that start from its code, or that did.
  needsMerge: boolean;
};

export type StepPull =
  // Nothing says yet that there is one.
  | { kind: "not asked" }
  // The code service did not answer. `note` only while its limit holds the questions back.
  | { kind: "unread"; note?: string }
  | {
      kind: "read";
      found?: {
        number: number;
        url: string;
        state: "OPEN" | "CLOSED" | "MERGED";
      };
    };

type Decided = Pick<Step, "finished" | "pull" | "state">;

const held = (reason: string, told?: true): StepState => ({
  ...{ kind: "held", reason, told },
});

// Before its pull request is read, which can say it too.
export const hasFinished = ({
  ending,
  run,
  step,
  turn,
  wasAsked,
}: StepFacts): true | undefined =>
  step.finished ||
  run?.done?.includes("code") ||
  ending?.kind === "finished" ||
  (!wasAsked && turn.kind === "done") ||
  undefined;

export const asksForPull = (facts: StepFacts) =>
  !facts.here &&
  !!(
    hasFinished(facts) ||
    facts.step.pull ||
    facts.run?.pull ||
    facts.turn.kind !== "working"
  );

// Neither the owner nor another step has to do something about it.
export const isFollowed = ({ kind }: StepState) =>
  kind === "working" || kind === "review";

// Whether Ducky could not look at its agent or its pull request, so that nothing is known.
export const isUnseen = (
  { run, turn }: StepFacts,
  pull: StepPull,
  { state }: Decided,
) =>
  isFollowed(state) &&
  (pull.kind === "unread" ||
    // Its workflow says more than its agent.
    ((!run || !!run.dismissed) &&
      ((turn.kind === "working" && !!turn.unread) ||
        (turn.kind === "lost" && !!turn.hidden))));

// What the step says while something keeps Ducky from looking further.
const meanwhile = ({ state }: StepFacts["step"], note?: string): StepState =>
  note && (state.kind === "working" || state.kind === "review")
    ? { ...state, note }
    : state;

export const whilePaused = (facts: StepFacts, note: string): Decided => ({
  ...{ finished: hasFinished(facts), pull: facts.step.pull },
  state: meanwhile(facts.step, note),
});

// What became of a step. It only reads its arguments.
export function decideStep(facts: StepFacts, pull: StepPull): Decided {
  const { ending, here, needsMerge, run, step, turn, waited } = facts;
  let finished = hasFinished(facts);
  // The end of its agent is certain, also without the code service.
  if (pull.kind === "unread")
    return {
      ...{ finished, pull: step.pull },
      state: meanwhile(step, pull.note),
    };
  const outcome = pull.kind === "read" ? pull.found : undefined;
  // Its pull request is an answer too.
  if (outcome && turn.kind === "done" && ending?.kind !== "needsYou")
    finished = true;
  const decide = (): StepState => {
    if (outcome?.state === "MERGED" || here === "done") return { kind: "done" };
    if (outcome?.state === "CLOSED")
      return held(`#${outcome.number} was closed without a merge.`);
    if (ending?.kind === "needsYou") return held(ending.reason, true);
    if (
      ending?.kind === "finished" &&
      (!needsMerge ||
        // It changed nothing, so there is no code to start from.
        (!run?.local?.commit && !waited.merged))
    )
      return { kind: "done" };
    if (run && !run.dismissed) {
      const { state } = run;
      if (state.kind === "stopped") return held(state.reason, true);
      if (state.kind === "waiting") {
        const { note, step, you } = state;
        if (you || state.project === "missing")
          return held(note ?? "Its workflow waits for you.", true);
        return {
          kind: step === "code" || step === "open" ? "working" : "review",
          note,
        };
      }
      const answer = finalAnswer(run);
      if (answer?.kind === "asks")
        return held(answer.question ?? answer.reason, true);
      if (here) return { kind: "ready", here: true };
    }
    if (
      turn.kind === "working" &&
      !turn.unread &&
      !facts.waitsForYou &&
      whyOverdue("agent", facts.now, facts.startedAt)
    )
      return held(`Its agent did not end after ${agentHours} hours. Check it.`);
    // The check sent the work back, or its answer did not come yet.
    if (ending?.kind === "open") return { kind: "working" };
    if (turn.kind === "none") return { kind: "working" };
    if (turn.kind === "working") return { kind: "working", note: turn.note };
    if (turn.kind === "lost" && turn.hidden)
      return { kind: "working", note: turn.reason };
    // Its agent ended badly, so its end never comes for the step that waits for it.
    if (outcome && (finished || !waited.finished)) return { kind: "ready" };
    if (turn.kind === "lost") return held(turn.reason);
    // The code service can show a new pull request late.
    if (!turn.rested) return { kind: "working" };
    if (turn.kind === "unsure") return held(turn.note);
    if (here && !finished)
      return held(
        "Its workflow was stopped before the end of the work. Read the answer of its agent.",
      );
    if (needsMerge)
      return held(
        here
          ? "Its workflow was stopped, and another step waits for the merge of its branch. Read the answer of its agent."
          : "Its agent opened no pull request, and another step waits for its merge. Read its answer, then open the pull request.",
      );
    return finished
      ? { kind: "done" }
      : held(
          "Its agent opened no pull request, and did not say that it finished. Read its answer.",
        );
  };
  return {
    // Nothing is left to wait for after its merge, however its agent ended.
    finished:
      finished || outcome?.state === "MERGED" || here === "done" || undefined,
    pull: outcome ? { number: outcome.number, url: outcome.url } : step.pull,
    state: decide(),
  };
}
