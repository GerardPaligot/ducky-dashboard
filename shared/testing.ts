import { type ProfileId } from "./schema/profiles.ts";
import { type PR } from "./schema/pulls.ts";

// The use that tries the product. No other file names it in a rule.
export const testsProduct = (profile?: ProfileId) => profile === "tester";

// How its agents test. The bot adds only what is special to its project.
export function testingMethod(profile: ProfileId) {
  if (!testsProduct(profile)) return;
  return [
    "Take the success criteria from the task, else from the issue that the pull request closes, else from its description. Do not invent any.",
    "Read how to start the product in the project's instructions and in those below. Use it as a person does: page, app, command or API. Passing tests alone do not count.",
    "Try each criterion, then the main failure and limit of the change.",
    "Use only test data, a separate copy and a free port. Never use the owner's running copy, a real account or production data. If there is no other way, do not test, and say so. At the end, stop everything you started and delete your temporary files.",
    "Report a failure only after it happened twice from a clean start. Leave style, missing tests and performance to the other reviewers. Keep a problem that the base branch has too in your answer here, unless the task asks to fix it.",
    "In each finding, give the steps, what happens and what should happen. Describe the product and never quote the task. Put it on the changed line that causes it, or on the closest related one.",
    "List every criterion in your answer here as passed, failed or not tested, with how you tried it.",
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
