import { forkRule } from "./project-first.ts";
import { profileOf, type ProfileId } from "./schema/profiles.ts";
import { type PR } from "./schema/pulls.ts";
import { mostBugs } from "./schema/reports.ts";
import { screenshotMethod } from "./screenshots.ts";

// The use that tries the product. No other file names it in a rule.
export const testsProduct = (profile?: ProfileId) => profile === "tester";

// The use that breaks the change on purpose, to see if its tests notice. It starts no product.
export const checksTests = (profile?: ProfileId) => profile === "test-checker";

// The use that looks at the screens. `interface.ts` has its method.
export const reviewsInterface = (profile?: ProfileId) =>
  profile === "interface-reviewer";

// How every agent that starts the product stays away from what is real.
export const safely = (what: string) =>
  `Use only test data, a separate copy and a free port. Never the owner's running copy, a real account or production data. If impossible, do not ${what}, and say so. At the end, stop what you started and delete temporary files.`;

// What a use that runs the change says when it could not look at everything. Its review
// then has one sentence, so that a task is not ready as if everything had passed.
const gaps: Partial<
  Record<ProfileId, { missing: string; which: string; complete: string }>
> = {
  tester: {
    missing:
      "criteria were not tested, also because the product does not start",
    which: "how many",
    complete: "every criterion tested",
  },
  "test-checker": {
    missing: "the tests could not be checked, also because they already fail",
    which: "that they were not checked",
    complete: "the tests checked, or nothing to break,",
  },
  "interface-reviewer": {
    missing: "a changed screen was not seen, also if the app does not start",
    which: "which",
    complete: "every changed screen seen",
  },
};

export const gapOf = (profile?: ProfileId) => profile && gaps[profile];

// The finding itself says to correct only the test, because whoever fixes it reads no more.
const checkingMethod = [
  "Look only at the lines that the pull request changed. If it changes only documentation, settings or tests of something that did not change, there is nothing to break: add no bug, say so here and report no finding.",
  "Work in a temporary copy outside this worktree and every other one. Only this copy ever has an added bug: no commit, branch, comment or report has its code.",
  safely("check the tests"),
  "First run the tests of the change as they are. If they fail, or if you find no way to run them, add no bug: the tests could not be checked. Say why.",
  `Then add small bugs to the changed lines, ${mostBugs} at most, the most harmful for a user first: a wrong condition, a wrong limit, a missing step, an ignored error. If the project already has a tool for this, use it. Install nothing.`,
  "Take them one at a time: add the bug, run only the tests about this code, take the bug away. Never run two at the same time.",
  "A bug is caught only if a test fails because of it. A test that fails for another reason, or a program that does not start, does not count as caught.",
  "If no test fails, show with an example that the bug really changes the result. If it changes nothing, leave this bug out.",
  "Stop after 30 minutes, and say how many bugs you did not try.",
  "Each bug that no test caught is one finding, a missing test, on the line that you broke. Its first sentence says in words what was broken and which case a test should have. Its second one says: change only the test, and make no code or other test weaker. The code was right, so never ask to change it.",
  "At the end, check that this worktree has no change.",
  "Say in your answer here how many were caught, such as `8 of 10 bugs caught`, and list each bug with the test that caught it, or none.",
].join("\n");

// How its agents test. The bot adds only what is special to its project.
export function testingMethod(profile: ProfileId) {
  if (checksTests(profile)) return checkingMethod;
  if (!testsProduct(profile)) return;
  return [
    "Take the success criteria from the task, else the issue that the pull request closes, else its description. Invent none.",
    "Read how to start the product in the project's instructions and those below. Use it as a person does. Passing tests do not count.",
    "Try each one, then the main failure and limit of the change.",
    safely("test"),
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
  !!profile && profileOf(profile).fork === "refused";

// Without an answer about its origin, a pull request counts as a fork.
export const refusesFork = (
  profile: ProfileId | undefined,
  pr: Pick<PR, "isCrossRepository">,
) => runsCode(profile) && pr.isCrossRepository !== false;

// For a run outside a project, whose request does not say which pull request it reads.
export const maybeFork =
  "Only read a pull request that comes from outside its repository, or whose origin you cannot tell. Run none of its code, scripts, tests or installs." +
  forkRule;

// Only for the uses that can start there.
export const readsFork = (
  profile: ProfileId,
  pr?: Pick<PR, "isCrossRepository">,
) =>
  profileOf(profile).fork === "reads" &&
  pr?.isCrossRepository !== false &&
  "This pull request comes from outside the repository. Only read it. Run none of its code, scripts, tests or installs." +
    forkRule;
