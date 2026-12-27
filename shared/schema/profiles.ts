// What an agent can be asked to do, which the page calls a job. `label` is the name
// of an agent that no bot started. `bot` is the first name of a bot for this job, and
// `picture` its first picture. `edits` is false when it only reads the checkout.
// `review` is set when it only reads a pull request to report on it, so it can start
// without a task. "posts" can also publish its findings on GitHub, "local" cannot.
// `shares` is set when several of its agents can work in one worktree at the same time,
// because they only read it.
export const profiles = [
  {
    id: "auto",
    label: "dstack:auto",
    job: "Implement a task",
    bot: "Implementer",
    picture: "bird",
    description: "Implement the task and verify the result.",
    requiresPR: false,
    edits: true,
    review: false,
    shares: false,
  },
  {
    id: "perf-improver",
    label: "Performance improver",
    job: "Improve performance",
    bot: "Performance improver",
    picture: "panda",
    description:
      "Reproduce a slowdown, measure it and keep only the changes with a proven gain.",
    requiresPR: false,
    edits: true,
    review: false,
    shares: false,
  },
  {
    id: "architect",
    label: "dstack:architect",
    job: "Design a task",
    bot: "Designer",
    picture: "turtle",
    description:
      "Find how to solve a task and recommend an approach. Do not edit code.",
    requiresPR: false,
    edits: false,
    review: false,
    shares: false,
  },
  {
    // Saved defaults and past launches use this ID.
    id: "challenger",
    label: "dstack:interrogate",
    job: "Challenge a design or a change",
    bot: "Challenger",
    picture: "dog",
    description:
      "Challenge the assumptions and identify risks. Do not edit code.",
    requiresPR: false,
    edits: false,
    review: "local",
    shares: false,
  },
  {
    id: "reviewer",
    label: "PR reviewer",
    job: "Review a pull request",
    bot: "Reviewer",
    picture: "cat",
    description: "Review the diff for regressions and missing tests.",
    requiresPR: true,
    edits: false,
    review: "posts",
    shares: true,
  },
  {
    id: "perf-reviewer",
    label: "Performance reviewer",
    job: "Review performance",
    bot: "Performance reviewer",
    picture: "shrimp",
    description:
      "Report only the slowdowns that the pull request adds, each with its number, without editing code.",
    requiresPR: true,
    edits: false,
    review: "posts",
    shares: true,
  },
  {
    id: "simplifier",
    label: "PR simplifier",
    job: "Simplify a pull request",
    bot: "Simplifier",
    picture: "worm",
    description:
      "Find the code to remove from the pull request, without changing the pull request itself.",
    requiresPR: true,
    edits: false,
    review: "posts",
    shares: false,
  },
  {
    id: "architecture-reviewer",
    label: "Architecture reviewer",
    job: "Review the architecture",
    bot: "Architecture reviewer",
    picture: "shell",
    description:
      "Compare the pull request with its design and the rules of the project, without editing code.",
    requiresPR: true,
    edits: false,
    review: "posts",
    shares: true,
  },
  {
    id: "tester",
    label: "PR tester",
    job: "Test a pull request",
    bot: "Tester",
    picture: "rat",
    description:
      "Use the product, try each success criterion and report what fails, without editing code.",
    requiresPR: true,
    edits: false,
    review: "posts",
    shares: false,
  },
  {
    id: "investigator",
    label: "Investigator",
    job: "Find a cause",
    bot: "Investigator",
    picture: "rabbit",
    description: "Investigate the cause and report evidence. Do not edit code.",
    requiresPR: false,
    edits: false,
    review: false,
    shares: false,
  },
  {
    id: "ci-fixer",
    label: "CI fixer",
    job: "Fix CI",
    bot: "CI fixer",
    picture: "squirrel",
    description:
      "Diagnose failing checks, fix the cause locally and rerun affected tests.",
    requiresPR: true,
    edits: true,
    review: false,
    shares: false,
  },
  {
    id: "review-fixer",
    label: "Review fixer",
    job: "Address feedback",
    bot: "Feedback fixer",
    picture: "snail",
    description:
      "Evaluate PR feedback, fix valid issues, verify and push to the PR branch.",
    requiresPR: true,
    edits: true,
    review: false,
    shares: false,
  },
  {
    // Only "Fix conflicts" offers it.
    id: "conflict-fixer",
    label: "Conflict fixer",
    job: "Fix conflicts",
    bot: "Conflict fixer",
    picture: "fish",
    description:
      "Merge the base branch into the PR branch, solve the conflicts, verify and push.",
    requiresPR: true,
    edits: true,
    review: false,
    shares: false,
  },
  {
    // Only "Send to" offers it, to the agent that wrote the pull request.
    id: "findings-fixer",
    label: "Findings fixer",
    job: "Fix findings",
    bot: "Findings fixer",
    picture: "bug",
    description:
      "Check the robot comments of the PR, fix the valid ones, verify and push to the PR branch.",
    requiresPR: true,
    edits: true,
    review: false,
    shares: false,
  },
  {
    // Only a workflow starts it, with the teammate that leads the work of the project.
    id: "final-checker",
    label: "Final check",
    job: "Check finished work",
    bot: "Final checker",
    picture: "duck",
    description:
      "Check if the work on a pull request is really finished, and give Ducky one answer. Do not edit code.",
    requiresPR: true,
    edits: false,
    review: false,
    shares: true,
  },
  {
    // Only a workflow starts it, when its final check sends the work back.
    id: "final-fixer",
    label: "Finish the work",
    job: "Finish the work on a pull request",
    bot: "Finisher",
    picture: "duck",
    description:
      "Do what the final check found missing on a pull request, and verify it.",
    requiresPR: true,
    edits: true,
    review: false,
    shares: false,
  },
  {
    // Only "Project chat" offers it. It works in the main folder, without a task.
    id: "project-chat",
    label: "Project chat",
    job: "Talk about the project",
    bot: "Teammate",
    picture: "duck",
    description:
      "Answer the questions of the owner about the project, and help with ideas. Do not edit files.",
    requiresPR: false,
    edits: false,
    review: false,
    shares: false,
  },
  {
    // Like "project-chat". It can also read the state of its project from Ducky, and
    // propose a plan.
    id: "project-lead",
    label: "Project lead",
    job: "Lead the work of the project",
    bot: "Chief of Staff",
    picture: "duck",
    description:
      "Know the state of the project, and propose to the owner who does what, and in which order. Do not edit files.",
    requiresPR: false,
    edits: false,
    review: false,
    shares: false,
  },
  {
    id: "custom",
    label: "Custom",
    job: "Follow its instructions",
    bot: "Helper",
    picture: "bot",
    description: "Follow the supplied instructions.",
    requiresPR: false,
    edits: true,
    review: false,
    shares: false,
  },
] as const;

export type ProfileId = (typeof profiles)[number]["id"];

export const profileOf = (id: ProfileId) => profiles.find((p) => p.id === id)!;

export const canPost = (id: ProfileId) => profileOf(id).review === "posts";

// Ducky starts them itself, so no bot has one of these jobs.
export const internalJobs: readonly ProfileId[] = [
  "findings-fixer",
  "final-checker",
  "final-fixer",
];
