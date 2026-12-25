// What an agent can be asked to do, which the page calls a job. `label` is the name
// of an agent that no bot started. `bot` is the first name of a bot for this job, and
// `picture` its first picture. `edits` is false when it only reads the checkout.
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
  },
  {
    id: "architect",
    label: "dstack:architect",
    job: "Compare designs",
    bot: "Designer",
    picture: "turtle",
    description: "Compare designs and recommend an approach. Do not edit code.",
    requiresPR: false,
    edits: false,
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
  },
  {
    id: "reviewer",
    label: "PR reviewer",
    job: "Review a pull request",
    bot: "Reviewer",
    picture: "cat",
    description:
      "Review the diff for regressions and missing tests. Report findings locally.",
    requiresPR: true,
    edits: false,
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
  },
] as const;

export type ProfileId = (typeof profiles)[number]["id"];

export const profileOf = (id: ProfileId) => profiles.find((p) => p.id === id)!;
