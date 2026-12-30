import { z } from "zod";
import { lineLimit, oneLineOf, text } from "./basics.ts";

// What an agent answers when it tested if an idea is worth it, before anybody builds it.

export const ideaLimits = { details: 4000, proofs: 12 };

export const decision = z.enum(["do", "smaller", "dont", "later"]);

export type Decision = z.infer<typeof decision>;

const line = oneLineOf(lineLimit);

const about = <const States extends readonly [string, ...string[]]>(
  states: States,
) => z.strictObject({ state: z.enum(states), note: line });

const proof = z.strictObject({
  how: z.enum(["measured", "read", "guessed"]),
  what: line,
});

export const evaluationFields = {
  decision,
  // One sentence, which the lists show.
  reason: line,
  // "none" is a project without such a file, or a file where nothing applies.
  principles: about(["fits", "against", "none"]),
  goal: about(["moves", "still", "none"]),
  // The note has the number. "none" is a test that is too small to tell, or that did not run.
  test: about(["yes", "no", "between", "none"]),
  proofs: z.array(proof).min(1).max(ideaLimits.proofs),
  // The idea in one sentence, the limits, the commands and the numbers, and what is left.
  details: text
    .trim()
    .min(1)
    .max(ideaLimits.details)
    .regex(/^[^\0]*$/u),
};

const evaluation = z.strictObject(evaluationFields);

export type Evaluation = z.infer<typeof evaluation>;

// What an agent sends to Ducky, once.
export const evaluated = evaluation
  .extend({ answer: z.literal("evaluated") })
  .refine(
    ({ decision, test }) => decision === "later" || test.state !== "none",
    "Without a result of the test, the decision is `later`.",
  )
  .refine(
    ({ decision, test }) => decision !== "dont" || test.state !== "between",
    "A result between yes and no cannot give `dont`.",
  )
  .refine(
    ({ decision, proofs }) =>
      decision === "later" || proofs.some((p) => p.how !== "guessed"),
    "A guess alone never decides. Without another proof, the decision is `later`.",
  );
