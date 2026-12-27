import { type ProfileId } from "./schema/profiles.ts";
import { type PR } from "./schema/pulls.ts";
import { screenshotMethod } from "./screenshots.ts";

// The use that tries the product. No other file names it in a rule.
export const testsProduct = (profile?: ProfileId) => profile === "tester";

// How its agents test. The bot adds only what is special to its project.
export function testingMethod(profile: ProfileId) {
  if (!testsProduct(profile)) return;
  return [
    "Take the success criteria from the task, else the issue that the pull request closes, else its description. Invent none.",
    "Read how to start the product in the project's instructions and those below. Use it as a person does. Passing tests do not count.",
    "Try each one, then the main failure and limit of the change.",
    "Use only test data, a separate copy and a free port. Never the owner's running copy, a real account or production data. If impossible, do not test, and say so. At the end, stop what you started and delete temporary files.",
    screenshotMethod,
    "Report a failure only if it happened twice from a clean start. Leave style, missing tests and performance to others. Keep a problem of the base branch in your answer here, unless it is the task.",
    "In each finding, give the steps, what happens and what should happen. Never quote the task. Put it on the changed line that causes it, or the closest one.",
    "List every criterion in your answer here as passed, failed or not tested, and how. Say which images are missing, or why none is needed.",
  ].join("\n");
}

export const forkRefused =
  "This bot runs the code of the pull request, so it cannot start for a fork.";

// The uses whose agents run the code of the pull request.
const runsCode = (profile?: ProfileId) =>
  testsProduct(profile) || profile === "simplifier";

// Without an answer about its origin, a pull request counts as a fork.
export const refusesFork = (
  profile: ProfileId | undefined,
  pr: Pick<PR, "isCrossRepository">,
) => runsCode(profile) && pr.isCrossRepository !== false;
