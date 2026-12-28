import { z } from "zod";
import { text } from "./basics.ts";
import { queue } from "./limits.ts";
import { findingId } from "./local.ts";

// What an agent learned from the comments of the reviewers, and what the owner decided.

const at = z.iso.datetime();

const pullNumber = z.int().positive();

// The first comment of a review thread, or a finding of a review in Ducky.
const commentId = z.union([z.int().positive(), findingId]);

// How many rules the owner has to decide about at most.
export const mostRules = 5;

// How many merged pull requests one agent reads at most.
export const mostPulls = 50;

// In how many pull requests a problem came back before it is worth a rule.
export const cameBack = 3;

// How many merged pull requests start an agent of the week.
export const weeklyPulls = 10;

// Five of them still fit in one prompt.
export const ruleTextLimit = 400;

const line = (most: number) =>
  text
    .trim()
    .min(1)
    .max(most)
    .regex(/^[^\p{Cc}]*$/u, "Use one line without control characters.");

const ruleText = text
  .trim()
  .min(1)
  .max(ruleTextLimit)
  .regex(/^[^\0]*$/u);

// Inside the repository.
const file = line(160).regex(
  /^(?![/~\\])(?!.*(^|\/)\.\.?(\/|$))[^\\:<>"|?*`]+$/u,
  "Give the path of a file inside the repository.",
);

const reason = line(300);

// A test or a check finds the problem alone. A text only asks for it.
export const ruleHow = z.enum(["test", "check", "text"]);

export type RuleHow = z.infer<typeof ruleHow>;

const added = {
  type: z.literal("add"),
  how: ruleHow,
  text: ruleText,
  // Where it goes.
  file,
};

const removed = {
  type: z.literal("remove"),
  // The rule that the project has now.
  text: ruleText,
  file,
  // Why nobody needs it, or what it contradicts.
  reason,
};

const cited = z.array(commentId).min(1).max(500);

// What the agent sends. Ducky counts the comments and the pull requests itself.
export const lessonAnswer = z.strictObject({
  rules: z
    .array(
      z.discriminatedUnion("type", [
        z.strictObject({ ...added, comments: cited }),
        z.strictObject(removed),
      ]),
    )
    .max(mostRules),
  // The new comments about a rule that the owner refused.
  again: z
    .array(z.strictObject({ id: z.uuid(), comments: cited }))
    .max(100)
    .optional(),
});

export type LessonAnswer = z.infer<typeof lessonAnswer>;

// Those that the rule would have avoided. Never their text.
export const lessonComment = z.object({ id: commentId, pull: pullNumber });

export type LessonComment = z.infer<typeof lessonComment>;

const decided = {
  // A rule that is proposed again keeps its ID.
  id: z.uuid(),
  // Absent while the owner did not decide.
  answer: z.enum(["accepted", "refused"]).optional(),
};

export const lessonRule = z.discriminatedUnion("type", [
  z.object({
    ...added,
    ...decided,
    comments: z.array(lessonComment),
    // The owner refused it before, and twice as many comments are about it now.
    again: z.literal(true).optional(),
  }),
  z.object({ ...removed, ...decided }),
]);

export type LessonRule = z.infer<typeof lessonRule>;

// A rule that the owner refused.
export const refusedRule = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  rule: lessonRule,
  // How many comments were about it then.
  count: z.int().min(0),
  // All of them, with those that came since.
  comments: z.array(lessonComment),
});

export type RefusedRule = z.infer<typeof refusedRule>;

export const lessonState = z.discriminatedUnion("kind", [
  // Only one of the week waits, for a place or for its account.
  z.object({
    kind: z.literal("waiting"),
    queue: queue.optional(),
    note: text.optional(),
  }),
  z.object({ kind: z.literal("working") }),
  z.object({ kind: z.literal("stopped"), at, reason: text }),
  // The owner decides.
  z.object({ kind: z.literal("proposed"), at }),
  // Nothing was worth a rule.
  z.object({ kind: z.literal("empty"), at }),
  // An agent writes the accepted rules. `launch` is its request ID.
  // `refused` is what Apply forgot, for when the owner sees the rules again.
  z.object({
    ...{ kind: z.literal("applied"), at, launch: z.uuid() },
    refused: z.array(refusedRule).optional(),
  }),
  z.object({ kind: z.literal("closed"), at }),
]);

export type LessonState = z.infer<typeof lessonState>;

export const lesson = z.object({
  // The request ID of its launch.
  id: z.uuid(),
  projectId: z.uuid(),
  createdAt: at,
  // Ducky started it by itself.
  weekly: z.literal(true).optional(),
  // What the agent reads. Empty while it waits.
  pulls: z.array(z.object({ number: pullNumber, mergedAt: at })),
  // The last merge that it read, once it answered. The next one starts after it.
  read: at.optional(),
  rules: z.array(lessonRule),
  state: lessonState,
});

export type Lesson = z.infer<typeof lesson>;

export const shownLessons = z.object({
  // The latest one of each project that is not closed.
  list: z.array(lesson),
  // The projects that learn every week.
  weekly: z.array(z.uuid()),
});

export const lessonRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("learn"), projectId: z.uuid() }),
  z.strictObject({
    type: z.literal("weekly"),
    projectId: z.uuid(),
    on: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("decide"),
    id: z.uuid(),
    rule: z.uuid(),
    // Without it, the owner takes their decision back.
    answer: z.enum(["accepted", "refused"]).optional(),
    // The rule in new words of the owner. Without them, it keeps its text.
    text: ruleText.optional(),
  }),
  // Takes the card away. The refused rules stay refused.
  z.strictObject({ type: z.literal("close"), id: z.uuid() }),
  // The agent that applied the rules stopped before its pull request.
  z.strictObject({ type: z.literal("reopen"), id: z.uuid() }),
]);

export type LessonRequest = z.infer<typeof lessonRequest>;
