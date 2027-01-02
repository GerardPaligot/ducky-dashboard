import { shareParts } from "../project-first.ts";

// How a bot writes code without a skill of the owner. With an approved design, its rules
// decide how to build, so they come first.
export const buildSteps = (follow = false) =>
  [
    "Work in this order:",
    "- Read the task, the instructions of the project, and the code that you will change, with its callers and its tests. Write down for yourself what must be true at the end.",
    ...(follow
      ? []
      : [
          "- Choose the smallest change that makes all of it true. Use what the project already has before you add something.",
        ]),
    "- For a bug, first write a test that fails because of it.",
    "- Change one thing at a time, and run the tests close to it. Follow the style of the code around it.",
    shareParts,
    "- At the end, run the checks of the project, and try the result as its user would. Never make a test weaker or remove one to pass.",
    "- Read your whole change once, as a reviewer. Remove what the task does not need.",
    "- Say what you checked and how, and what you could not check. Never say that something works if you did not run it.",
    ...(follow ? ["The rules of the design come before these."] : []),
  ].join("\n");
