import { type Agent } from "./schema/agents.ts";
import { type Bot } from "./schema/bots.ts";
import { type DesignState, type ShownDesign } from "./schema/designs.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";

// The job that writes a design. No other file names it in a rule.
export const designs = (profile?: ProfileId) => profile === "architect";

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

// What a design should not exceed. The owner can still approve a longer one.
export const wordLimit = 500;

export const countWords = (text: string) =>
  text.split(/\s+/).filter(Boolean).length;

export const designItem = (id: string) => "Design:" + id;

// Nobody decided about it yet.
export const isOpen = ({ state }: Pick<ShownDesign, "state">) =>
  ["working", "review", "missing"].includes(state.kind);

export const needsReview = ({ state }: Pick<ShownDesign, "state">) =>
  state.kind === "review" || state.kind === "missing";

// Whether a design speaks for the agent that writes it. A question still needs an answer,
// and what the agent does after the decision is other work.
export const speaksFor = (
  { id, status, updatedAt }: Pick<Agent, "id" | "status" | "updatedAt">,
  designs: ShownDesign[] = [],
) =>
  status !== "waiting" &&
  designs.some(
    ({ designer, state }) =>
      designer.agentId === id &&
      (!("at" in state) || Date.parse(updatedAt) <= Date.parse(state.at)),
  );

export function designLabel(state: DesignState): {
  tone: string;
  label: string;
  detail?: string;
} {
  switch (state.kind) {
    case "working":
      return {
        tone: "running",
        label: "Writing the design",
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
