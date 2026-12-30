import { codeOf, type Code } from "../services/index.ts";
import { hereIn, type ComputerId } from "./places.ts";
import { type Commenter } from "./schema/comments.ts";
import { type ProfileId } from "./schema/profiles.ts";

const whereToLook =
  "Check sign-in and rights; outside data and the commands, files and addresses made from it; secrets and private data in code, logs or answers; new or updated dependencies; CI rights.";

const whereToTry = (computer?: ComputerId) =>
  `Try a problem only in a temporary copy on ${hereIn(computer)}, with false data, then delete it. Never use a running product, an outside address or a real account, key or person. Use only the project's security commands, install nothing, and send no code or problem to a service.`;

const whatToSay =
  "says who can use it, how the data gets there, what they get, and a correction";

const secrets =
  "Never write a secret or private data, only its file, line and kind. A pushed secret must be replaced, even if removed later.";

const older = "Older problems:";

// How a Guardian works. The bot adds only what is special to its project. A review has
// little room, because its prompt also holds the rules for comments.
export function securityMethod(
  use: ProfileId,
  // Who can read the comments of a review that posts.
  audience?: Commenter["audience"],
  { command, none }: Code = codeOf(),
  computer?: ComputerId,
) {
  if (use === "security-reviewer")
    return [
      // A workflow has its prompts approved before the pull request and its base exist.
      `Read the task, then the project's security rules. ${none ? "" : "Fetch the base. "}Report only what this pull request adds or makes easier to use.`,
      whereToLook,
      "From a fork, or if unsure, only read and run no code.",
      whereToTry(computer),
      `Each finding, highest first, starts with fix(security): and High, Medium or Low. It ${whatToSay}.`,
      secrets,
      audience === "public" &&
        "Comments are public: only what is wrong and the correction. Keep the rest here.",
      "Never post a suspicion without this path, or what the default branch already has, even if now easier to use. Keep both in your answer here.",
      `End it with what you checked and could not check, then the line "${older} none" or "${older} some".`,
    ]
      .filter(Boolean)
      .join("\n");
  if (use === "security-finder")
    return [
      "Read the part of the code that the task or the instructions name. Without one, start with what can be reached from outside.",
      whereToLook,
      whereToTry(computer),
      `Each problem, highest first, is High, Medium or Low. It ${whatToSay}. Keep a problem without this path apart, as a suspicion.`,
      secrets,
      "Change nothing, create no issue and post nothing. The owner decides what becomes a task.",
      "Say what you read and what you did not read. Never say that the project is safe.",
    ].join("\n");
  if (use === "security-fixer")
    return [
      "Read the security rules of the project. First show the problem with a test that fails because of it, or explain why you cannot.",
      "Then make the smallest correction, and show that the test passes. Run the checks of the project.",
      "Look for the same problem in the rest of the code. Correct each place, or name it in your answer here.",
      whereToTry(computer),
      secrets,
      !none &&
        `If you are asked to open a pull request, check with ${command} if the repository is public. If it is, or if you cannot tell, its commits, title and description say what was wrong and how you corrected it, not how to use it. They never name a problem that stays in the code.`,
      "Report how you proved the problem and the correction.",
    ]
      .filter(Boolean)
      .join("\n");
}

// What the last line of a review of the security says about problems that were there before
// the pull request, which nobody may post. Undefined without that line.
export function olderProblem(answer = "") {
  const last = answer.trimEnd().split("\n").at(-1)!;
  const said = last
    .replace(/[*_`"“”]/g, "")
    .trim()
    .match(new RegExp(`^${older} (none|some)\\.?$`, "i"));
  return said ? said[1].toLowerCase() === "some" : undefined;
}

// Whether its agent ends its answer with that line.
export const reviewsSecurity = (use?: ProfileId) => use === "security-reviewer";
