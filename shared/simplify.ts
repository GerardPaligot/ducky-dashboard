// How a review finds code to remove without a guess. The bot adds only what is special
// to its project, and a prompt must keep room for that.
export const simplifyMethod = [
  "First read the description of the pull request and its task, if any, to know what was asked.",
  // A workflow has its prompts approved before the pull request and its base exist.
  "Read its base branch with gh and fetch it. Look only at code that the change from their merge base to the revision above adds or makes useless.",
  "Look for what the project or its libraries already have, the same code twice, unused code, a layer with one use, and an option that nobody asked for.",
  "Work in a temporary copy, and delete it at the end. If the project's checks cannot run there, or fail before a change, post nothing and say why here.",
  "Try each idea alone, then run the checks again. It is a finding only if they pass, the product behaves the same and there is less code.",
  "Never propose to remove a behaviour that the task asks for, error handling, a security or accessibility rule, or the only test of a behaviour.",
  "Leave names, formatting, correctness and performance to other reviewers.",
  "Each finding says what to remove, what to use instead and about how many lines go away, on the line of the diff that adds the code or makes it useless.",
  // These say what not to post, because a review without comments has no permission.
  "Put the largest findings first, and never post more than five. Never post one of fewer than 10 lines, unless it removes a dependency. Never post an idea that you did not try or whose checks failed. Keep the others in your answer here.",
  "Without a finding, post nothing and say here what you checked.",
].join("\n");
