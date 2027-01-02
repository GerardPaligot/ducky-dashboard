// The words of the page for what the owner sets up, so that the command says the same.
import { refineFrom } from "./schema/splits.ts";

export const settingNames = {
  workflow: "Use this workflow",
  openPull: "How does it open?",
  ci: "Who fixes a failed CI?",
  place: "Where do the bots review?",
  summary: "Add a summary to the pull request",
  corrects: "What does it correct?",
  merge: "Who merges?",
  guard: "Ducky always asks you before it merges",
  answer: "Who answers a blocked agent?",
  design: "Who approves the design?",
  stack: "When does the pull request of an early task open?",
  refine: `Refine a task with ${refineFrom} success criteria or more first?`,
  account: "Wait once an account has used",
  harness: "Bots start with",
  computer: "Runs on",
  relay: "Address of the relay",
  updates: "Updates come from",
} as const;

export const openPullNames = { on: "By itself", off: "You open it" };

export const stackNames = {
  on: "On top of the task before",
  off: "After the merge of the task before",
};

export const refineNames = {
  on: "Suggest it",
  off: "Only when you turn it on",
};

export const yesNames = { on: "Yes", off: "No" };
