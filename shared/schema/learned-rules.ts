import { z } from "zod";
import { commitId } from "./basics.ts";
import { lessonComment } from "./lessons.ts";
import { file, ruleHow, ruleState, ruleText, subject } from "./rule-parts.ts";

// The rules from the reviews that a merged pull request brought, and what came back since.
// Never the text of a comment.

const at = z.iso.datetime();

const pullNumber = z.int().positive();

// The pull requests that count, and the comments where the mistake was.
export const ruleCount = z.object({
  pulls: z.array(pullNumber),
  comments: z.array(lessonComment),
});

export type RuleCount = z.infer<typeof ruleCount>;

// One for each merged rule. Its words stay in its lesson.
export const learnedRule = z.object({
  // The ID of the rule in its lesson.
  id: z.uuid(),
  projectId: z.uuid(),
  lesson: z.uuid(),
  // What brought it into the project.
  pull: pullNumber,
  commit: commitId,
  mergedAt: at,
  // Empty until the agent gives one.
  subjects: z.array(subject),
  before: ruleCount,
  // The last quote of it that Ducky found in the project.
  place: z.object({ file, text: ruleText(200), at }).optional(),
  // The rule that it took the place of.
  changes: z.uuid().optional(),
  // Ducky does not follow it any more.
  end: z
    .object({
      at,
      why: z.enum(["gone", "changed", "removed"]),
      pull: pullNumber.optional(),
    })
    .optional(),
});

export type LearnedRule = z.infer<typeof learnedRule>;

// What one look found about one rule.
export const ruleLook = z.object({
  ...{ lesson: z.uuid(), rule: z.uuid(), at },
  ...ruleCount.shape,
});

export type RuleLook = z.infer<typeof ruleLook>;

// For the page.
export const shownRule = z.object({
  id: z.uuid(),
  text: ruleText(),
  how: ruleHow,
  file,
  mergedAt: at,
  pull: pullNumber,
  state: ruleState,
  since: ruleCount,
  before: ruleCount,
  // The version that it took the place of.
  earlier: z.object({ text: ruleText(), since: ruleCount }).optional(),
});

export type ShownRule = z.infer<typeof shownRule>;
