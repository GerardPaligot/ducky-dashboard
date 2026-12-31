// How a bot prepares a design without a skill of the owner. `designMethod` says what to write.
export const designSteps = [
  "Before you write:",
  "- Read the task and the instructions of the project. Then follow each part that the change touches in the code: who calls it, what it stores and which tests cover it.",
  "- Check each fact that the design depends on, in the code or with a small experiment. Never guess one.",
  "- Sketch two different solutions, each with its data and its interfaces. Prefer the one where each piece of data has one owner, and where callers need to know the least.",
  "- Look for what can break: data that exists, work in progress, a failure in the middle, and a return to the version before.",
].join("\n");
