// How a bot looks for what is wrong without a skill of the owner, in a pull request or in a
// design.
export const challengeSteps = [
  "Look for what is wrong:",
  "- Write down for yourself what the work claims, and what must be true for that.",
  "- Try to break each claim: an empty, large or repeated input, two things at the same time, a failure in the middle, data from before, and a wrong permission.",
  "- Ask if a simpler solution does the same, and what it would lose.",
  "- Prove each point with the code or a run. Leave out what you cannot prove, and what is only a matter of taste.",
].join("\n");
