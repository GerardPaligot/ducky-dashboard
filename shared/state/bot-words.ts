// What a bot can do, and what a change of it does, in the words of the owner.

export const botWords = {
  concurrency:
    "One bot can work on several tasks at the same time. Each start is a new agent, without memory of the others.",
  changed:
    "A change applies to the next starts. It changes no running agent and no planned agent.",
  deleted: "This bot was deleted. Its results stay.",
  silent: "It posts no comment. You can change that in its settings.",
  fixesHere: "Check the findings of the review, fix the valid ones and verify.",
  noSteps: "has no steps for the bot that writes the code",
};

// Whether an Assistant writes the issues of its ideas.
export const issueWords = {
  allowed:
    "Its prompt allows it to create or edit an issue only after you say yes to its text.",
  refused: "It gives you the text of an issue, and creates nothing.",
  creates: (noun: string, service: string) =>
    `It can create an ${noun} on ${service}, each after you say yes to its text.`,
  onlyText: "It creates no issue or task. It gives you the text.",
  startsNext:
    "It writes the title and the text of an idea in the conversation. You start the work with them.",
};

// The bot that leads the work of a project, and the ones that talk about it.
export const talkWords = {
  proposes:
    "It proposes who does what, and in which order. Nothing starts before you approve its plan on the page of the project.",
  oneLead: "Only one teammate at a time leads the work of a project.",
  oneTalk: "It has one at a time in each project.",
};

// What a bot needs to know about the project.
export const needWords = {
  tests:
    "If the project does not explain how to start the app with test data and how to take a screenshot of it, write it here. To check the tests, it only needs to know how to run them.",
  screens:
    "It looks at the screens of the app. The technical design of a task comes from an Architect. If the project does not explain how to start the app with test data, write it here.",
};

// What a bot with a job of the owner does by itself.
export const ownWords = {
  writes:
    "Its code goes through the workflow of the project, on a branch of its own. It closes no task.",
  reads: "Its result goes to you in Ducky. It changes nothing.",
  asksForFork: "It always asks you for a pull request from a fork.",
  asksAfterEvent: "It always asks you after an event of a script.",
  paused: "Paused. It starts nothing until you resume it.",
  pause: "A pause stops new starts. It stops no agent that works.",
  closed:
    "This task is closed. The bot starts anyway, and does not open it again.",
};
