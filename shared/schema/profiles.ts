// `edits` is false when the profile only reads the checkout.
export const profiles = [
  {
    id: "auto",
    label: "dstack:auto",
    description: "Implement the task and verify the result.",
    requiresPR: false,
    edits: true,
  },
  {
    id: "architect",
    label: "dstack:architect",
    description: "Compare designs and recommend an approach. Do not edit code.",
    requiresPR: false,
    edits: false,
  },
  {
    // Saved defaults and past launches use this ID.
    id: "challenger",
    label: "dstack:interrogate",
    description:
      "Challenge the assumptions and identify risks. Do not edit code.",
    requiresPR: false,
    edits: false,
  },
  {
    id: "reviewer",
    label: "PR reviewer",
    description:
      "Review the diff for regressions and missing tests. Report findings locally.",
    requiresPR: true,
    edits: false,
  },
  {
    id: "investigator",
    label: "Investigator",
    description: "Investigate the cause and report evidence. Do not edit code.",
    requiresPR: false,
    edits: false,
  },
  {
    id: "ci-fixer",
    label: "CI fixer",
    description:
      "Diagnose failing checks, fix the cause locally and rerun affected tests.",
    requiresPR: true,
    edits: true,
  },
  {
    id: "review-fixer",
    label: "Review fixer",
    description:
      "Evaluate PR feedback, fix valid issues, verify and push to the PR branch.",
    requiresPR: true,
    edits: true,
  },
  {
    // Only "Fix conflicts" offers it.
    id: "conflict-fixer",
    label: "Conflict fixer",
    description:
      "Merge the base branch into the PR branch, solve the conflicts, verify and push.",
    requiresPR: true,
    edits: true,
  },
  {
    // Only "Send to" offers it, to the agent that wrote the pull request.
    id: "findings-fixer",
    label: "Findings fixer",
    description:
      "Check the robot comments of the PR, fix the valid ones, verify and push to the PR branch.",
    requiresPR: true,
    edits: true,
  },
  {
    id: "custom",
    label: "Custom",
    description: "Follow the supplied instructions.",
    requiresPR: false,
    edits: true,
  },
] as const;

export type ProfileId = (typeof profiles)[number]["id"];
