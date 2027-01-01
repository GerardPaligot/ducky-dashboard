import { z } from "zod";
import { commitId, resourceId, text } from "./basics.ts";
import { later } from "./later.ts";
import { sentRows } from "./proofs.ts";

// The final check of a pull request, at the end of a workflow.

export const reasonLimit = 1500;

// Read by an agent and shown on the page.
export const words = text
  .trim()
  .min(1)
  .max(reasonLimit)
  .regex(/^[^\0]*$/u);

// The only reasons to ask the owner, for a final check and for a blocked agent. Their words
// are in `shared/asking.ts`.
export const askReason = z.enum([
  "scope",
  "loss",
  "access",
  "cost",
  "injection",
]);

export type AskReason = z.infer<typeof askReason>;

// What the owner can do with a question about finished work, with one click. It never
// starts by itself.
export const recommendation = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("merge") }),
  // For the author. The owner can change it.
  z.strictObject({ do: z.literal("send"), message: words }),
]);

export type Recommendation = z.infer<typeof recommendation>;

export const decisionLimits = { count: 12, length: 300 };

// What the agent decided without the owner, one short sentence each.
export const decisions = z
  .array(words.max(decisionLimits.length))
  .max(decisionLimits.count);

// Who does what is missing: the one that fixes the findings of the workflow, or the bot
// that fixes CI.
const target = z.enum(["findings", "ci"]);

export const pointLimits = { count: 8, length: 300 };

// What a reviewer has to check, because nobody did.
const points = z
  .array(words.max(pointLimits.length))
  .min(1)
  .max(pointLimits.count);

export type Target = z.infer<typeof target>;

// What the findings are worth, with any answer. `judged` in `results.ts` reads it later, so
// that a list with an error never holds back a merge.
const findings = z.unknown().optional();

// The list of the success criteria, complete. Ducky keeps it apart from the check.
const proof = sentRows.optional();

// What the agent of a check sends to Ducky, once.
export const verdict = z.discriminatedUnion("answer", [
  z.strictObject({
    answer: z.literal("merge"),
    commit: commitId,
    reason: words,
    decisions,
    // What only the owner can check, after the merge.
    toTry: words.optional(),
    findings,
    proof,
  }),
  z.strictObject({
    answer: z.literal("back"),
    commit: commitId,
    to: target,
    // Whether the work has to change. Without a new commit, as for the description of the
    // pull request, another check of the same one follows.
    newCommit: z.boolean(),
    reason: words,
    decisions,
    // For the owner, once an agent has nothing left to fix. The next check asks it, if it
    // still matters.
    question: words.optional(),
    findings,
    proof,
  }),
  z.strictObject({
    answer: z.literal("ask"),
    commit: commitId,
    because: askReason,
    question: words,
    reason: words,
    recommend: recommendation,
    decisions,
    toTry: words.optional(),
    findings,
    proof,
  }),
  // A proof is missing. The work comes back to another check after it.
  z.strictObject({
    answer: z.literal("review"),
    commit: commitId,
    points,
    // A reviewer of the workflow, by the request ID of its step. Without one, the bot that
    // fixes the findings, or the author, checks the points.
    reviewer: z.uuid().optional(),
    reason: words,
    decisions,
    findings,
    proof,
  }),
]);

export type Verdict = z.infer<typeof verdict>;

const at = z.iso.datetime();

// The owner asked for it in the conversation of the task. The text is then from the Chief of
// Staff, and never the words of the owner.
export const inTalk = z.literal(true).optional();

// The agent that got the work back changed no code, and another check of the same commit
// follows. An older release drops it.
const unchanged = z.literal(true).optional();

// What happened after a check, in order. The last one says where it is.
export const checkEvent = z.discriminatedUnion("kind", [
  // Ducky asks the owner, whatever the answer was: there was none, or a rule of Ducky
  // stops the merge or the work.
  // With `unchecked`, the answer says nothing about the work as it is now.
  z.object({
    ...{ kind: z.literal("asked"), at, reason: text },
    unchecked: z.literal(true).optional(),
  }),
  // An agent gets the work back. Its launch record is the proof that it started.
  z.object({
    kind: z.literal("sent"),
    at,
    to: z.enum([...target.options, "author"]),
    requestId: z.uuid(),
    // What the owner wrote. Without it, the agent gets the reason of the check.
    text: words.optional(),
    talk: inTalk,
    // The owner did not answer the question, so the text is what the Chief of Staff
    // recommended. An older release drops it.
    late: z.literal(true).optional(),
  }),
  // The owner wants another check of the same commit. With `failed`, Ducky starts it,
  // because its agent failed or gave no answer.
  z.object({
    ...{ kind: z.literal("again"), at, failed: text.optional() },
    // What the owner wrote to the final check.
    text: words.optional(),
    talk: inTalk,
    unchanged,
    // Ducky starts it, because a review in Ducky changed after the check.
    newer: z.literal(true).optional(),
  }),
  // The pull request has another commit, so the answer does not count any more. With
  // `reported`, the agent that was asked for a proof ended instead.
  z.object({
    ...{ kind: z.literal("outdated"), at },
    reported: z.literal(true).optional(),
    unchanged,
    // The new commit came before the message of the event `late` started, so nobody got it.
    unsent: z.literal(true).optional(),
  }),
  // Ducky asked the code service for the merge, which can have happened.
  z.object({ kind: z.literal("merging"), at }),
  z.object({ kind: z.literal("merged"), at, by: z.enum(["ducky", "you"]) }),
]);

export type CheckEvent = z.infer<typeof checkEvent>;

export const check = z.object({
  // The launch of its agent, which is the proof that it started.
  requestId: z.uuid(),
  // What it is about.
  head: commitId,
  base: text,
  at,
  // The answer of its agent. Absent until then, and when it gave none.
  answer: z
    .object({
      kind: z.enum(["merge", "back", "ask"]),
      at,
      reason: text,
      to: target.optional(),
      // Only with "back". An answer from before this field expects a commit.
      newCommit: z.boolean().optional(),
      question: text.optional(),
      // An answer from before Ducky asked for them has none of these.
      because: askReason.optional(),
      recommend: recommendation.optional(),
      decisions: z.array(text).optional(),
      toTry: text.optional(),
      // Only when it asked for a proof. The kind is then "back", because an older release
      // refuses another one, and drops these two.
      points: z.array(text).optional(),
      reviewer: z.uuid().optional(),
      // It took the place of the answer before, for the same commit, so it has no launch.
      talk: inTalk,
    })
    .optional(),
  // When the owner tried what only they can check.
  tried: at.optional(),
  // How long its question waits for the owner. An older release drops it.
  later: later.optional(),
  events: z.array(checkEvent),
});

export type Check = z.infer<typeof check>;

export const guardLimit = 50;

// Files and folders of the repository. `matchesPath` in `shared/final.ts` reads them.
export const guarded = z
  .array(
    text
      .trim()
      .min(1)
      .max(256)
      .regex(/^[^\x00-\x1f/][^\x00-\x1f]*$/u),
  )
  .max(guardLimit);

// Who merges in a checkout. Not a part of its workflow, so that a page with an older
// workflow can never turn it on.
export const merging = z.object({
  sourceId: resourceId,
  by: z.enum(["you", "lead"]),
  // Since when. An answer from before does not start a merge.
  since: at.optional(),
  // The files that Ducky never merges by itself.
  guarded,
});

export type Merging = z.infer<typeof merging>;

// Who approves the designs of a checkout. Only once the owner chose, because the default
// follows the bots of the project.
export const approving = z.strictObject({
  sourceId: resourceId,
  // With "later", the Chief of Staff approves when the owner did not answer.
  by: z.enum(["you", "later", "lead"]),
});

export type Approving = z.infer<typeof approving>;

// The last answers in a checkout, and how often the owner agreed with "Merge".
export const checkHistory = z.object({
  sourceId: resourceId,
  // The latest first.
  last: z.array(
    z.object({
      runId: z.uuid(),
      title: text,
      pull: z.object({ number: z.number(), url: text }),
      check,
    }),
  ),
  // How many times the answer was "Merge", and how many of those the owner merged
  // without asking for a change.
  merge: z.number(),
  agreed: z.number(),
  // How many of the last answers were decided without the owner.
  alone: z.number(),
});

export type CheckHistory = z.infer<typeof checkHistory>;

export const historyLength = 10;
