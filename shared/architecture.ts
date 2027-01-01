import { readBase } from "./base.ts";
import { type Code } from "../services/index.ts";
import { partHead } from "./parts.ts";
import { listParts, type Part } from "./schema/parts.ts";
import { type ProfileId } from "./schema/profiles.ts";

// The use that compares a pull request with its design. No other file names it in a rule.
export const reviewsArchitecture = (profile?: ProfileId) =>
  profile === "architecture-reviewer";

// Stands for how the agent of a review gets the approved design, which Ducky knows only at the start.
export const approvedBlank = "<how to read the approved design>";

const others = "Check the other points";

const unchecked = `${others}, and say in your answer here that the design was not checked.`;

// A command, because the prompt must not hold the design. Without an approved design
// there is nothing to compare, and that is not a failure.
export const approvedAs = {
  object: (id: string) =>
    `run \`git cat-file blob ${id}\` in this worktree. If this fails: ${unchecked}`,
  none: `there is none. ${others}.`,
  unread: `Ducky could not give it to you. ${unchecked}`,
};

export const fillApproved = (prompt: string, how: string) =>
  prompt.replaceAll(approvedBlank, how);

// How its agents review the parts that they are asked for. The bot adds only what is special
// to its project, and a prompt must keep room for that.
export function architectureMethod(code: Code, parts: readonly Part[]) {
  const simplicity = parts.includes("simplicity");
  const documentation = parts.includes("documentation");
  return [
    "Read the description of the pull request and its task, if any.",
    // A workflow has its prompts approved before the pull request and its base exist.
    `${readBase(code)} Look only at what the pull request adds, or makes useless or wrong, since their merge base. Do not run its code.`,
    `The design that the owner approved: ${approvedBlank}`,
    "Read the written rules on the default branch, such as AGENTS.md and architecture documents.",
    "Report only what you can prove, by part. Each part has its own limit:",
    `${partHead("architecture")}, most serious first:`,
    "- The code departs from the design, and the pull request does not say so.",
    "- The code breaks a written rule, or changes one that neither the task nor the design mentions.",
    "- It changes a public API, a saved data format or a dependency, and neither the task nor the design says so.",
    "- The same data or decision has two owners that can disagree.",
    "Each names the rule or what was agreed, and one consequence.",
    ...(simplicity
      ? [
          `${partHead("simplicity")}, largest first: what the project or its libraries already have, a duplicate, unused code, a layer with one use, an option that nobody asked for.`,
          "Each says what to remove, what to use instead and about how many lines go away. Keep behaviour that the task asks for, error handling, security and accessibility rules, and the only test of a behaviour.",
        ]
      : []),
    ...(documentation
      ? [
          `${partHead("documentation")}: first each text that the change makes wrong, then what a user or a developer misses.`,
          "Each names the file, the text and the correction, checked against the code. One finding for each file, and none about style.",
        ]
      : []),
    "Keep the others, older problems and preferences without a rule in your answer here.",
    `Leave ${listParts([
      "bugs",
      "speed",
      ...(simplicity ? [] : ["extra code"]),
      ...(documentation ? [] : ["documentation"]),
      "missing tests",
    ])} to other reviewers.`,
    `The design is private. ${code.none ? "In Ducky" : "On " + code.name}, describe a problem in your own words. Never quote it, name its file or say where it is.`,
    "Without a finding, post nothing and say here what you checked.",
  ].join("\n");
}
