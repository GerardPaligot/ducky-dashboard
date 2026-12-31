import { postedAt } from "./base.ts";
import { codeOf, type Code } from "../services/index.ts";
import { type ProfileId } from "./schema/profiles.ts";

// How the two uses about performance get numbers that the owner can trust. The bot adds only
// what is special to its project.
export function performanceMethod(
  profile: ProfileId,
  code: Code = codeOf(),
  // The sentence of the owner that goes with the skill.
  note?: string,
) {
  if (profile === "perf-improver")
    return [
      ...(note ? [note] : []),
      "Before you change any code, reproduce the slowness and measure it. If you cannot reproduce it, stop, change nothing and say what you tried.",
      "Look for work to remove before you make work faster. Change one thing at a time, and measure it. Keep a change only if its gain is larger than the noise between runs. Otherwise undo it.",
      "Time at least 5 runs before and 5 runs after, alternating between the two, with the same command and the same data. Say if the computer was busy.",
      "When times are not reliable, count work instead, such as requests or files read.",
      "Keep the behaviour of the product. Run the checks of the project.",
      "Report the value before, the value after, the range of the runs and the command. If you are asked to open a pull request, put them in its description too.",
    ].join("\n");
  if (profile === "perf-reviewer")
    return [
      // A workflow has its prompts approved before the pull request and its base exist.
      `${code.none ? "Ducky says where the change starts. Compare that commit" : `Read the base branch of the pull request with ${code.command}, and fetch it. Compare their merge base`} with the revision above. Measure in temporary copies, and delete them when you finish.`,
      "Report only a slowdown that this pull request adds and that you measured or counted on both sides. Give the number in each finding, for example one more request for each row.",
      "Count work, such as requests or files read, when you can. For times, alternate at least 5 runs of each side, and report only a difference larger than the noise. Say if the computer was busy.",
      `Keep a suspicion without proof in your answer here. Never post it ${postedAt(code)}.`,
      "Leave correctness, style and missing tests to the other reviewers.",
      "Without a proven slowdown, post nothing and say here what you checked.",
    ].join("\n");
}
