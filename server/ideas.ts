// What only the evaluation of an idea needs on the server: the answer of its agent, what it
// ends, and what the next teammate reads.
import { howToAsk } from "../shared/asking.ts";
import { evaluationOf } from "../shared/completions.ts";
import {
  beginsWork,
  decisionLabels,
  evaluatesIdea,
  evaluationNote,
} from "../shared/evaluations.ts";
import { lineLimit } from "../shared/schema/basics.ts";
import { reasonLimit } from "../shared/schema/checks.ts";
import {
  type Completion,
  type CompletionEvent,
  type Ending,
} from "../shared/schema/completions.ts";
import {
  decision,
  evaluationFields,
  ideaLimits,
} from "../shared/schema/ideas.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type Stores } from "./storage/index.ts";

const lineOf = (line: "goal" | "principles" | "test") => ({
  state: evaluationFields[line].shape.state.options.join(" | "),
  note: "…",
});

export const howToEvaluate = {
  evaluated: {
    ...{ answer: "evaluated", decision: decision.options.join(" | ") },
    ...{ reason: "…", principles: lineOf("principles"), goal: lineOf("goal") },
    ...{ test: lineOf("test"), details: "…" },
    proofs: [{ how: "measured | read | guessed", what: "…" }],
  },
  ask: {
    ...{ answer: "ask", because: howToAsk.because },
    ...{ question: "…", recommend: "…" },
  },
  because: howToAsk.reasons,
  rules: [
    `\`details\` has at most ${ideaLimits.details} characters. In evaluated, each other text is one line of ${lineLimit} at most, with 1 to ${ideaLimits.proofs} proofs. In ask, each text has at most ${reasonLimit}.`,
    "A test without a result, or only guessed proofs, gives `later`. A result between yes and no never gives `dont`.",
    "Ducky refuses ask without one of the reasons in `because`. For anything else, decide yourself and go on.",
  ],
};

// Why this answer is not the one of an agent with this use.
export const wrongEnd = (use: ProfileId | undefined, { answer }: Ending) =>
  evaluatesIdea(use)
    ? answer === "finished" &&
      "You evaluate an idea, so send `evaluated` with your decision."
    : answer === "evaluated" &&
      "Only the agent that evaluates an idea sends `evaluated`. Send `finished` with your result.";

export function endEvent(value: Ending, at: string): CompletionEvent {
  switch (value.answer) {
    case "finished":
      return {
        ...{ kind: "finished", at, result: value.result },
        comment: value.comment,
      };
    case "evaluated": {
      const { answer: kind, ...evaluation } = value;
      return { kind, at, ...evaluation };
    }
    case "ask":
      return {
        ...{ kind: "question", at, because: value.because },
        ...{ question: value.question, recommend: value.recommend },
      };
  }
}

// Whether the owner began the work after they could read the answer, also with a start that
// they planned then. What a plan with several steps starts by itself was approved before, so
// it is no decision about the idea.
export function choseStart(value: Completion, starts: Assignment[]) {
  const evaluation = evaluationOf(value);
  return (
    !!evaluation &&
    starts.some((a) => {
      const chosenAt = a.planned ? a.plannedAt : (a.askedAt ?? a.createdAt);
      return (
        !!chosenAt &&
        beginsWork(a) &&
        Date.parse(chosenAt) > Date.parse(evaluation.at)
      );
    })
  );
}

// What an evaluation ends for what waits for its agent. That builds the idea, so only "Do it"
// lets it start without the owner. Undefined without an evaluation.
export function endOfIdea(value: Completion) {
  const last = value.events.at(-1);
  if (last?.kind === "completed" || (last?.kind === "over" && last.chose))
    return { kind: "finished" as const };
  const evaluation = evaluationOf(value);
  return (
    evaluation &&
    (evaluation.decision === "do"
      ? { kind: "finished" as const }
      : {
          kind: "needsYou" as const,
          reason: `${decisionLabels[evaluation.decision]}: ${evaluation.reason}`,
        })
  );
}

// What the teammate who begins the work reads of the last evaluation of this task. The form
// says it from what the pages have, so both look at the same ones.
export function noteOfIdea(
  { completions }: Pick<Stores, "completions">,
  task: Pick<Completion, "projectId" | "taskId">,
  // The text that the task has now.
  digest: string,
) {
  const last = completions.shown(task).findLast(evaluationOf);
  return (
    last &&
    evaluationNote(evaluationOf(last)!, {
      isOlder: last.digest !== digest,
    })
  );
}
