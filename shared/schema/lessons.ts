import { z } from "zod";
import { findingId } from "./local.ts";
import { text } from "./basics.ts";
import { proposalState } from "./proposals.ts";
import {
  cleanupText,
  file,
  line,
  ruleHow,
  ruleReasons,
  ruleState,
  ruleText,
  ruleToday,
  subject,
  whyProblem,
} from "./rule-parts.ts";
import { teamRef } from "./team.ts";
import { teamAnswer } from "./team-lessons.ts";

// What an agent learned from the comments of the reviewers and the corrections of the owner,
// and what the owner decided.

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

// How many corrections of the owner are worth one. One is enough with "Never again".
export const correctedTwice = 2;

// How many merged pull requests start an agent of the week.
export const weeklyPulls = 10;

const reason = line(300);

const added = {
  type: z.literal("add"),
  how: ruleHow,
  text: ruleText(),
  // Where it goes.
  file,
  ...ruleReasons,
};

const removed = {
  type: z.literal("remove"),
  // The rule that the project has now.
  text: ruleText(),
  file,
  // Why nobody needs it, or what it contradicts.
  reason,
};

const cited = z.array(commentId).min(1).max(500);

// The IDs of what the owner wrote.
const corrected = z.array(z.string().min(1).max(200)).min(1).max(100);

// What shows that a mistake came back.
const proofs = {
  comments: cited.optional(),
  corrections: corrected.optional(),
};

// Ducky knows itself how often a rule comes back, so a change can have none.
const hasProof = ({
  changes,
  comments,
  corrections,
}: {
  changes?: string;
  comments?: unknown[];
  corrections?: unknown[];
}) => !!changes || !!comments || !!corrections;

const noProof = "Name the comments or the corrections that show it.";

// The followed rule that a proposal takes the place of, or removes.
const changes = z.uuid().optional();

// What its check or its test does not see.
const misses = line(160).optional();

// What the agent says about one rule that Ducky follows.
const followedRule = z
  .strictObject({
    rule: z.uuid(),
    // Some words of the rule, or of its check, as they are in the project now.
    place: z.strictObject({ file, text: ruleText(200) }).optional(),
    gone: z.literal(true).optional(),
    // Only when Ducky says that it is missing.
    subject: subject.optional(),
    // The new comments that the rule should have avoided, and those that nobody is sure
    // about.
    comments: z.array(commentId).max(500).optional(),
    unsure: z.array(commentId).max(500).optional(),
  })
  .refine(
    ({ gone, place }) => !gone !== !place,
    "Give either `place` or `gone`.",
  );

export type FollowedRule = z.infer<typeof followedRule>;

// What the agent sends. Ducky counts the comments, the corrections and the pull requests
// itself.
export const lessonAnswer = z.strictObject({
  rules: z
    .array(
      z.discriminatedUnion("type", [
        z
          .strictObject({
            ...added,
            ...proofs,
            replaces: ruleReasons.replaces.unwrap().strict().optional(),
            ...{ changes, misses },
          })
          .superRefine((rule, context) => {
            const why = whyProblem(rule);
            if (why)
              context.addIssue({ code: "custom", path: ["why"], message: why });
          })
          .refine(hasProof, noProof),
        z.strictObject({ ...removed, changes }),
      ]),
    )
    .max(mostRules),
  // What is new about a rule that the owner refused.
  again: z
    .array(
      z.strictObject({ id: z.uuid(), ...proofs }).refine(hasProof, noProof),
    )
    .max(100)
    .optional(),
  // One for each rule that Ducky follows.
  followed: z.array(followedRule).max(200).optional(),
  // The rules of this project that other projects of its team learned too.
  team: z.array(teamAnswer).max(5).optional(),
});

export type LessonAnswer = z.infer<typeof lessonAnswer>;

// Those that the rule would have avoided. Never their text.
export const lessonComment = z.object({ id: commentId, pull: pullNumber });

export type LessonComment = z.infer<typeof lessonComment>;

// What the owner wrote that the rule would have avoided. Never the text.
export const lessonCorrection = z.object({
  id: z.string(),
  at,
  // The owner chose "Never again" beside it.
  never: z.literal(true).optional(),
});

export type LessonCorrection = z.infer<typeof lessonCorrection>;

const decided = {
  // A rule that is proposed again keeps its ID.
  id: z.uuid(),
  // Absent while the owner did not decide.
  answer: z.enum(["accepted", "refused"]).optional(),
};

// Only for a proposal about a rule that Ducky follows.
const changed = { changes, today: ruleToday.optional() };

// The owner refused it before, and twice as much is about it now.
const again = z.literal(true).optional();

export const lessonRule = z.discriminatedUnion("type", [
  z.object({
    ...{ ...added, ...decided, ...changed, again, misses },
    comments: z.array(lessonComment),
    corrections: z.array(lessonCorrection).optional(),
  }),
  z.object({
    ...{ ...removed, ...decided, ...changed, again },
    // Those that came back. Only for a rule that Ducky follows.
    comments: z.array(lessonComment).optional(),
  }),
]);

export type LessonRule = z.infer<typeof lessonRule>;

// A rule that the owner refused.
export const refusedRule = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  rule: lessonRule,
  // How many comments and corrections were about it then.
  count: z.int().min(0),
  // All of them, with those that came since.
  comments: z.array(lessonComment),
  corrections: z.array(lessonCorrection).optional(),
});

export type RefusedRule = z.infer<typeof refusedRule>;

export const lessonState = proposalState(refusedRule);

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
  // Only for the launch form: the accepted cleanup that this stands for. Nothing stores it.
  cleanup: cleanupText.optional(),
});

export type Lesson = z.infer<typeof lesson>;

export const shownLessons = z.object({
  // The latest one of each project that is not closed.
  list: z.array(lesson),
  // The projects that learn every week.
  weekly: z.array(z.uuid()),
  // How many rules are in each state. Only the projects with a merged rule.
  followed: z
    .array(
      z.object({
        projectId: z.uuid(),
        states: z.record(ruleState, z.int().min(0)),
      }),
    )
    .optional(),
  // The lessons of the teams that wait for the owner, without their text.
  team: z
    .array(
      z.object({
        id: z.uuid(),
        team: teamRef,
        // The one of the team.
        name: text,
        projectIds: z.array(z.uuid()),
        at,
      }),
    )
    .optional(),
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
    text: ruleText().optional(),
  }),
  // Takes the card away. The refused rules stay refused.
  z.strictObject({ type: z.literal("close"), id: z.uuid() }),
  // The agent that applied the rules stopped before its pull request.
  z.strictObject({ type: z.literal("reopen"), id: z.uuid() }),
  // Whether one correction of the owner is enough for a rule.
  z.strictObject({
    type: z.literal("never"),
    projectId: z.uuid(),
    correction: z.string().min(1).max(200),
    on: z.boolean(),
  }),
]);

export type LessonRequest = z.infer<typeof lessonRequest>;
