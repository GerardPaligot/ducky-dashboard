import { type Code } from "../services/index.ts";
// How code that exists gets simpler without a guess.
export const simplifyCodeMethod = [
  "Keep the behaviour of the product. Work only on the code that the task names.",
  "Before you change anything, run the checks of the project. If they cannot run or already fail, stop, change nothing and say why.",
  "Look for what the project or its libraries already have, duplicates, unused code, a layer with one use, and an option that nobody uses.",
  "Try one removal at a time, and run the checks after each one. Keep it only if they pass, the product behaves the same and there is less code. Otherwise undo it.",
  "If no check covers what a removal touches, prove in another way that the behaviour stays, or undo the removal.",
  "Never remove error handling, a security or accessibility rule, or the only test of a behaviour.",
  "Report each removal that you kept, how you proved it and about how many lines went away. Name those that you undid.",
].join("\n");

// How a review finds code to remove without a guess. The bot adds only what is special
// to its project, and a prompt must keep room for that.
export const simplifyMethod = ({ command }: Code) =>
  [
    "Read the description of the pull request and its task, if any, to know what was asked.",
    // A workflow has its prompts approved before the pull request and its base exist.
    `Read its base branch with ${command} and fetch it. Look only at code that the pull request adds or makes useless since their merge base.`,
    "Look for what the project or its libraries already have, duplicates, unused code, a layer with one use, and an option that nobody asked for.",
    "Run the project's checks in a temporary copy that you delete at the end. If they cannot run or already fail, post nothing and say why here.",
    "Try each idea there. It is a finding only if the checks pass, the product behaves the same and there is less code.",
    "Never propose to remove behaviour that the task asks for, error handling, a security or accessibility rule, or the only test of a behaviour.",
    "Leave names, formatting, correctness and performance to other reviewers.",
    "Each finding, on a line of the diff, says what to remove, what to use instead and about how many lines go away.",
    // These say what not to post, because a review without comments has no permission.
    "Never post more than five, largest first. Never post one under 10 lines, unless it removes a dependency. Never post an untried or failed idea. Keep the others in your answer here.",
    "Without a finding, post nothing and say here what you checked.",
  ].join("\n");
