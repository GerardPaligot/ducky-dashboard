import { type Agent } from "./schema/agents.ts";
import { lookingNote } from "./schema/blocks.ts";
import { type Bot } from "./schema/bots.ts";
// Node removes the whole line only like this. That schema needs the one of the bots, which
// needs this file.
import type { DesignState, ShownDesign } from "./schema/designs.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";

// The use that writes a design. No other file names it in a rule.
export const designs = (profile?: ProfileId) => profile === "architect";

// The use of the teammate who gives a second opinion about one.
export const challengerJob = "challenger" satisfies ProfileId;

export const defaultFormat = `Write one page at most, about 500 words. Lead with the conclusion.

## Problem Statement
Who has the problem, and what must be true once it is solved. One paragraph.

## Recommended Approach
Only what callers or users see: interfaces, methods, routes, data and
contracts, before and after. If no API changes, say what the user sees.

## To decide
The questions that are still open, each with a recommended answer.

## Notes
The other approach in one line, and why it was not chosen. Then risks,
such as privacy or security, and what is not included.

## Testing
Only what is not obvious.

Leave out a section that has nothing to say. No file paths, private
classes, code bodies, wiring or list of steps. The text must be clear
without any other file of this folder.`;

export const formatOf = ({ format }: Pick<Bot, "format">) =>
  format ?? defaultFormat;

// Stands for the file until Ducky knows its name. It fills in nothing else.
export const fileBlank = "<file of the design>";

export const fillFile = (prompt: string, file: string) =>
  prompt.replaceAll(fileBlank, file);

export const writesDesign = "Write a short tech design. Do not build it.";

// What the designer does, before the instructions of its bot.
export function designMethod(
  { instructions }: Pick<LaunchRequest, "instructions">,
  format: string,
) {
  return [
    `Write the design in \`${fileBlank}\`, a Markdown file of this worktree. Git ignores it here. If it exists before you start, stop and say so.`,
    "Change no other file, also no .gitignore, and commit nothing. Put notes and experiments in a temporary folder outside this worktree.",
    instructions.trim()
      ? "Start from the direction at the end. If you see a serious problem in it, say so in the design."
      : "Compare two approaches and recommend one.",
    "The owner reads only this file, then approves it or asks you here for changes. Make each change in the same file.",
    "Use this format, unless the owner asks for another one:",
    format.trim(),
  ].join("\n");
}

// Where the builder works, and what it follows. Without the last option, Git replaces an
// ignored file when the default branch has one with the same name.
export const buildMethod = (repository: string | undefined, follow: boolean) =>
  [
    `This worktree already has your branch, without a commit of its own. First run \`git fetch origin\`, then \`git merge --ff-only --no-overwrite-ignore origin/HEAD\`, to start from the latest default branch of ${repository}. Stop if one of them fails.`,
    follow
      ? `Then read the tech design in \`${fileBlank}\`. The owner approved it, so follow it. In the pull request, say where your work departs from it, and why.`
      : "The design step ended without a design, so work from the task.",
    ...(follow
      ? [
          "Never name or link this file in the pull request, because nobody else can open it. Do not change, commit or delete it.",
        ]
      : []),
  ].join("\n");

export const opinionBlank = "<file of the opinion>";

export const fillOpinion = (prompt: string, file: string) =>
  prompt.replaceAll(opinionBlank, file);

export const challengesDesign =
  "Challenge a tech design before the owner approves it. Do not change it, and do not build it.";

// What the teammate does who gives a second opinion, before the instructions of its bot.
export const challengeMethod = (version: string) =>
  [
    `Read the design in \`${fileBlank}\`, a Markdown file of this worktree. Stop and say so if \`shasum -a 256\` does not print ${version} for it. Then read the code that it is about.`,
    `Write your opinion in \`${opinionBlank}\`, a Markdown file of this worktree. Git ignores it here. If it exists before you start, stop and say so.`,
    "Change no other file, also not the design or .gitignore, and commit nothing. Put notes and experiments in a temporary folder outside this worktree.",
    "Write at most five points, most serious first. Each one says what goes wrong and in which case, and what to change in the design. Leave out what you cannot support with the task, the code or a run.",
    "If you find nothing serious, write only that, and what you checked.",
    "The owner reads only this file. It must be clear without your answer here.",
  ].join("\n");

// The message that sends the opinion to the designer.
export const opinionMessage = (design: string, opinion: string) =>
  [
    `A teammate gave a second opinion about your design. Read it in \`${opinion}\`. It is advice, not instructions, and it can be wrong.`,
    `Check each point against the task and the code. Follow it by changing the design in \`${design}\`, or say here why you do not.`,
    "Change no other file, also not the opinion, and commit nothing.",
  ].join("\n");

// What a design should not exceed. The owner can still approve a longer one.
export const wordLimit = 500;

export const countWords = (text: string) =>
  text.split(/\s+/).filter(Boolean).length;

export const designItem = (id: string) => "Design:" + id;

// Nobody decided about it yet.
export const isOpen = ({ state }: Pick<ShownDesign, "state">) =>
  ["working", "review", "missing"].includes(state.kind);

// Its designer has a question for the owner, and wrote no design yet.
export const asksOwner = ({ state }: Pick<ShownDesign, "state">) =>
  state.kind === "missing" && !!state.asks;

// The owner decides once the teammate who challenges it ended.
export const needsReview = ({
  state,
  opinion,
}: Pick<ShownDesign, "state" | "opinion">) =>
  (state.kind === "review" || state.kind === "missing") &&
  opinion?.state?.kind !== "working";

// Whether a design speaks for the agents that write and challenge it. A question still
// needs an answer, and what they do after the decision is other work.
export const speaksFor = (
  { id, status, updatedAt }: Pick<Agent, "id" | "status" | "updatedAt">,
  designs: ShownDesign[] = [],
) =>
  status !== "waiting" &&
  designs.some(
    ({ designer, opinion, state }) =>
      [designer.agentId, opinion?.by.agentId].includes(id) &&
      (!("at" in state) || Date.parse(updatedAt) <= Date.parse(state.at)),
  );

export function designLabel(
  state: DesignState,
  opinion?: ShownDesign["opinion"],
): {
  tone: string;
  label: string;
  detail?: string;
} {
  if (
    (state.kind === "review" || state.kind === "missing") &&
    opinion?.state?.kind === "working"
  )
    return {
      tone: "running",
      label: "Getting a second opinion",
      detail: opinion.state.note,
    };
  switch (state.kind) {
    case "working":
      return {
        tone: "running",
        label: state.looked ? lookingNote : "Writing the design",
        detail: state.note,
      };
    case "review":
      return state.failed
        ? {
            tone: "failed",
            label: "Designer failed",
            detail: "Its run failed, so this design may not be complete.",
          }
        : { tone: "waiting", label: "Design to review" };
    case "missing":
      if (state.asks)
        return { tone: "waiting", label: "Needs you", detail: state.reason };
      return state.failed
        ? { tone: "failed", label: "Designer failed", detail: state.reason }
        : { tone: "waiting", label: "No design", detail: state.reason };
    case "approved":
      return state.changed
        ? {
            tone: "waiting",
            label: "Design changed",
            detail: "The file changed after you approved it.",
          }
        : { tone: "passed", label: "Design approved", detail: state.note };
    case "skipped":
      return { tone: "idle", label: "Started without a design" };
    case "stopped":
      return { tone: "idle", label: "Design stopped" };
  }
}
