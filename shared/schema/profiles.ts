import { allParts, purposeOf } from "./parts.ts";

// What an agent can be asked to do, which the page calls a use. The kind of a bot in
// `kinds.ts` says which ones it has. `label` is the name of an agent that no bot started.
// `edits` is false when it only reads the checkout. `fork` is about a pull request of a fork:
// "refused" runs its code, so it never starts there, "writes" would push to it, so it does not
// start either, and "reads" may only read it. `pushes` is set when its prompt lets it
// push to the branch of a pull request without another question.
// `review` is set when it only reads a pull request to report on it, so it can start
// without a task. "posts" can also publish its findings on the code service, "local"
// cannot. `shares` is set when several of its agents can work in one worktree at the same
// time, because they only read it. `looks` is set when it looks at the whole project in the
// reading folder, which is only for uses that neither edit nor push.
export const profiles = [
  {
    id: "auto",
    label: "Write the code",
    use: "Write the code",
    description: "Implement the task and verify the result.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "perf-improver",
    label: "Performance improver",
    use: "Improve performance",
    description:
      "Reproduce a slowdown, measure it and keep only the changes with a proven gain.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "architect",
    label: "Design",
    use: "Write the design",
    description:
      "Find how to solve a task and recommend an approach. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    // Saved defaults and past launches use this ID.
    id: "challenger",
    label: "Challenge",
    use: "Challenge a design or a change",
    description:
      "Challenge the assumptions and identify risks. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: "local",
    shares: false,
  },
  {
    id: "idea-evaluator",
    label: "Idea evaluator",
    use: "Evaluate the idea",
    description:
      "Test if the idea is worth it before anybody builds it, and say do it, do a smaller version, don't or not yet.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "reviewer",
    label: "PR reviewer",
    use: "Review the change",
    description: "Review the diff for regressions and missing tests.",
    requiresPR: true,
    edits: false,
    fork: "reads",
    pushes: false,
    review: "posts",
    shares: true,
  },
  {
    id: "perf-reviewer",
    label: "Performance reviewer",
    use: "Review performance",
    description:
      "Report only the slowdowns that the pull request adds, each with its number, without editing code.",
    requiresPR: true,
    edits: false,
    fork: "reads",
    pushes: false,
    review: "posts",
    shares: true,
  },
  {
    id: "simplifier",
    label: "PR simplifier",
    use: "Find the code to remove",
    description:
      "Find the code to remove from the pull request, without changing the pull request itself.",
    requiresPR: true,
    edits: false,
    fork: "refused",
    pushes: false,
    review: "posts",
    shares: false,
  },
  {
    id: "architecture-reviewer",
    label: "Architecture reviewer",
    use: "Review the architecture",
    description: purposeOf(allParts),
    requiresPR: true,
    edits: false,
    fork: "reads",
    pushes: false,
    review: "posts",
    shares: true,
  },
  {
    id: "tester",
    label: "PR tester",
    use: "Test the change",
    description:
      "Use the product, try each success criterion and report what fails, without editing code.",
    requiresPR: true,
    edits: false,
    fork: "refused",
    pushes: false,
    review: "posts",
    shares: false,
  },
  {
    id: "test-checker",
    label: "Test checker",
    use: "Check the tests",
    description:
      "Add small bugs to a temporary copy of the change, one at a time, and report those that no test catches.",
    requiresPR: true,
    edits: false,
    fork: "refused",
    pushes: false,
    review: "posts",
    shares: false,
  },
  {
    id: "interface-reviewer",
    label: "Interface reviewer",
    use: "Review the interface",
    description:
      "Report where the changed screens differ from the rest of the app, without editing code.",
    requiresPR: true,
    edits: false,
    fork: "refused",
    pushes: false,
    review: "posts",
    shares: false,
  },
  {
    id: "code-simplifier",
    label: "Code simplifier",
    use: "Simplify existing code",
    description:
      "Simplify existing code, and keep only the removals that are proven safe.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "docs-writer",
    label: "Documentation writer",
    use: "Write the documentation",
    description:
      "Write or update the documentation that the task asks for. Do not change code.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "docs-reviewer",
    label: "Documentation reviewer",
    use: "Review the documentation",
    description:
      "Report what the pull request makes wrong or leaves out in the documentation, without editing anything.",
    requiresPR: true,
    edits: false,
    fork: "reads",
    pushes: false,
    review: "posts",
    shares: true,
  },
  {
    id: "docs-updater",
    label: "Documentation updater",
    use: "Update the documentation",
    description:
      "Correct the documentation that the pull request makes wrong or leaves out, verify it and push to the PR branch.",
    requiresPR: true,
    edits: true,
    fork: "writes",
    pushes: true,
    review: false,
    shares: false,
  },
  {
    id: "security-fixer",
    label: "Security fixer",
    use: "Fix a security problem",
    description:
      "Prove the security problem of the task, make the smallest correction and look for the same problem elsewhere.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "security-finder",
    label: "Security finder",
    use: "Look for security problems",
    description:
      "Look for security problems in the code that exists, without editing code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "security-reviewer",
    label: "Security reviewer",
    use: "Review the security",
    description:
      "Report the security problems that the pull request adds. Do not edit code.",
    requiresPR: true,
    edits: false,
    fork: "reads",
    pushes: false,
    review: "posts",
    shares: true,
  },
  {
    id: "investigator",
    label: "Investigator",
    use: "Find a cause",
    description: "Investigate the cause and report evidence. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "ci-fixer",
    label: "CI fixer",
    use: "Fix CI",
    description:
      "Diagnose failing checks, fix the cause locally and rerun affected tests.",
    requiresPR: true,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "review-fixer",
    label: "Review fixer",
    use: "Address feedback",
    description:
      "Evaluate PR feedback, fix valid issues, verify and push to the PR branch.",
    requiresPR: true,
    edits: true,
    fork: "writes",
    pushes: true,
    review: false,
    shares: false,
  },
  {
    id: "conflict-fixer",
    label: "Conflict fixer",
    use: "Fix conflicts",
    description:
      "Merge the base branch into the PR branch, solve the conflicts, verify and push.",
    requiresPR: true,
    edits: true,
    fork: "writes",
    pushes: true,
    review: false,
    shares: false,
  },
  {
    // Only "Send to" offers it, to the agent that wrote the pull request.
    id: "findings-fixer",
    label: "Findings fixer",
    use: "Fix findings",
    description:
      "Check the robot comments of the PR, fix the valid ones, verify and push to the PR branch.",
    requiresPR: true,
    edits: true,
    fork: "writes",
    pushes: true,
    review: false,
    shares: false,
  },
  {
    // Only a workflow starts it, with the teammate that leads the work of the project.
    id: "final-checker",
    label: "Final check",
    use: "Check finished work",
    description:
      "Check if the work on a pull request is really finished, and give Ducky one answer. Do not edit code.",
    requiresPR: true,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: true,
  },
  {
    // Only a workflow starts it, when its final check sends the work back.
    id: "final-fixer",
    label: "Finish the work",
    use: "Finish the work on a pull request",
    description:
      "Do what the final check found missing on a pull request, and verify it.",
    requiresPR: true,
    edits: true,
    fork: "writes",
    pushes: true,
    review: false,
    shares: false,
  },
  {
    // Only a workflow of a plan starts it, with the Chief of Staff, when an agent ended its
    // turn and its step does not go on.
    id: "block-checker",
    label: "Blocked agent",
    use: "Unblock an agent",
    description:
      "Look at an agent that failed or is blocked in a task, and give Ducky one answer. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: true,
  },
  {
    // Only Ducky sends it, to the conversation of a task, when its design is written.
    id: "design-checker",
    label: "Design approval",
    use: "Approve a design",
    description:
      "Read the design of a task before anything is built, and give Ducky one answer. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: true,
  },
  {
    // Only Ducky starts it, with the Chief of Staff, when an agent finished a task without a
    // pull request.
    id: "result-checker",
    label: "Result check",
    use: "Check a result",
    description:
      "Check if the result of a task without a pull request is good, and give Ducky one answer. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: true,
  },
  {
    // Only a workflow sends it, to the agent that was blocked. Its step says what it can do.
    // Also a message between who writes the design of a task and who builds it.
    id: "block-fixer",
    label: "Go on after an answer",
    use: "Go on after an answer",
    description: "Go on with the step after an answer, and verify the result.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: true,
    review: false,
    shares: false,
  },
  {
    // It works in the main folder, without a task.
    id: "project-chat",
    label: "Project chat",
    use: "Talk about the project",
    description:
      "Answer the questions of the owner about the project, and help with ideas. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    // Like "project-chat". It can also read the state of its project from Ducky, and
    // propose a plan.
    id: "project-lead",
    label: "Project lead",
    use: "Lead the work of the project",
    description:
      "Know the state of the project, and propose to the owner who does what, and in which order. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    // The conversation of a task, with the Chief of Staff. It starts with the task or from
    // it. Ducky sends it each final check and each look at a blocked agent.
    id: "task-lead",
    label: "Task conversation",
    use: "Talk about a task",
    description:
      "Follow one task of this project until its merge, and answer the owner and Ducky about it. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: true,
  },
  {
    // Only the Workflow tab of a project starts it. It can only send its proposals to Ducky.
    id: "lesson-finder",
    label: "Learn from the reviews",
    use: "Learn from the reviews",
    description:
      "Find the mistakes that the reviewers of this project find again and again, and propose rules that avoid them. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
    looks: true,
  },
  {
    // Only Ducky starts these three, for the principles and the goals of a project. Each one
    // can only send its answer to Ducky. The two of the test have a worktree of their own.
    id: "compass-finder",
    label: "Propose principles and goals",
    use: "Propose principles and goals",
    description:
      "Find how the owner of this project chooses between two good options, and propose principles and measured goals. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
    looks: true,
  },
  {
    id: "compass-writer",
    label: "Prepare the test of the principles",
    use: "Prepare the test of the principles",
    description:
      "Turn earlier decisions into neutral situations with options. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "compass-tester",
    label: "Test the principles",
    use: "Test the principles",
    description:
      "Choose an option in each situation, only from the principles that you get. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    // Only the Workflow tab of a project starts it, or Ducky after a number of merges. It
    // can only send its proposals to Ducky.
    id: "cleanup-finder",
    label: "Look for what to clean",
    use: "Look for what to clean",
    description:
      "Look at the whole project for the few things that are worth a cleanup, and propose them. Do not edit files.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
    looks: true,
  },
  {
    // Only the page of a bot starts it. It works on an old commit, whose review stays in
    // Ducky. Its agent can see this name, so it does not say why somebody asked for it.
    id: "commit-reviewer",
    label: "Review of an old commit",
    use: "Review an old commit",
    description:
      "Review one commit and send the findings to Ducky. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    // It reads the findings of those reviews, without knowing who wrote them.
    id: "finding-matcher",
    label: "Comparison of findings",
    use: "Compare findings",
    description:
      "Say which findings are about the same problem. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    // It works before anybody splits or builds a big task.
    id: "task-researcher",
    label: "Research of a task",
    use: "Research a big task",
    description:
      "Read the task and the code, and say what the split of the task needs to know. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "task-splitter",
    label: "Split of a task",
    use: "Split a big task",
    description:
      "Propose the sub tasks of a big task, or say why it must stay whole. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "own-reader",
    label: "Do its own job, only reading",
    use: "Do its own job, only reading",
    description: "Do the job that the owner wrote. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "own-writer",
    label: "Do its own job, with code",
    use: "Do its own job, with code",
    description: "Do the job that the owner wrote, and verify the result.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    id: "start-chooser",
    label: "Choose which bots start",
    use: "Choose which bots start",
    description:
      "Compare what happened with the sentence of each bot, and say which ones start. Do not edit code.",
    requiresPR: false,
    edits: false,
    fork: "reads",
    pushes: false,
    review: false,
    shares: false,
  },
  {
    // No bot has it any more. Older launches and plans do, and so does the message of a
    // plan of the project.
    id: "custom",
    label: "Custom",
    use: "Follow its instructions",
    description: "Follow the supplied instructions.",
    requiresPR: false,
    edits: true,
    fork: "writes",
    pushes: false,
    review: false,
    shares: false,
  },
] as const satisfies readonly {
  id: string;
  label: string;
  use: string;
  description: string;
  requiresPR: boolean;
  edits: boolean;
  fork: "refused" | "writes" | "reads";
  pushes: boolean;
  review: false | "local" | "posts";
  shares: boolean;
  looks?: true;
}[];

export type ProfileId = (typeof profiles)[number]["id"];

export const profileOf = (
  id: ProfileId,
): (typeof profiles)[number] & { looks?: true } =>
  profiles.find((p) => p.id === id)!;

// A sentence about a use, for a project whose work stays on this Mac.
export const withoutPull = (said: string) =>
  said
    .replace(/ (on|without) a pull request/g, "")
    .replaceAll("pull request", "work");

export const canPost = (id: ProfileId) => profileOf(id).review === "posts";
