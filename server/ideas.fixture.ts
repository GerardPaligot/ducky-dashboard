import { type TestContext } from "node:test";
import { ideaJob } from "../shared/evaluations.ts";
import { investigating } from "./completions.fixture.ts";

const why = "The list is slow only with 2000 notes, and nobody has that many.";

// What the agent of an idea sends. Its details never reach a list whole.
export const evaluated = (more: object = {}) => ({
  ...{ answer: "evaluated", decision: "do", reason: why },
  principles: { state: "fits", note: "Offline first asks for it." },
  goal: { state: "none", note: "Ducky found no goals." },
  test: { state: "yes", note: "120 ms before and 40 ms after, spread 5 ms." },
  proofs: [{ how: "measured", what: "Ten runs of the same list." }],
  details: "Run the list with 2000 notes, then with a cache.",
  ...more,
});

export const against = {
  decision: "dont",
  test: { state: "no", note: "40 ms before and after, spread 5 ms." },
};

// An agent that evaluates an idea, in a project where the Chief of Staff checks the results
// and completes the tasks.
export const evaluating = (
  t: TestContext,
  { request, ...how }: Parameters<typeof investigating>[1] = {},
) => investigating(t, { ...how, request: { profile: ideaJob, ...request } });
