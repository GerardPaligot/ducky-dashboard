import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { askReason, inTalk, words } from "./checks.ts";

// An agent that failed, or ended its turn, while its step is not done.

// Where its agent stopped. With `code`, it left no work to send.
export const blockedStep = z.enum([
  ...["code", "commit", "review", "fix"],
  ...["open", "conflicts", "final"],
] as const);

export type BlockedStep = z.infer<typeof blockedStep>;

// What the agent of the Chief of Staff sends to Ducky, once.
export const unblocking = z.discriminatedUnion("answer", [
  z.strictObject({
    answer: z.literal("answer"),
    // For the blocked agent.
    message: words,
    reason: words,
  }),
  z.strictObject({
    answer: z.literal("ask"),
    because: askReason,
    question: words,
    // What the owner could answer, which is the recommendation.
    message: words,
    reason: words,
  }),
]);

export type Unblocking = z.infer<typeof unblocking>;

const at = z.iso.datetime();

// What happened after a look, in order. The last one says where it is.
export const blockEvent = z.discriminatedUnion("kind", [
  // Ducky asks the owner, whatever the answer was.
  z.object({ kind: z.literal("asked"), at, reason: text }),
  // The blocked agent gets a message. Its launch record is the proof that it was sent.
  z.object({
    kind: z.literal("sent"),
    at,
    // "ducky" when it started the agent again, once and without anybody.
    by: z.enum(["lead", "you", "ducky"]),
    text: words,
    requestId: z.uuid(),
    talk: inTalk,
    // Only for who reads it: it has no launch record, so nothing went out.
    unsent: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal("over"),
    at,
    // The step went on, the agent stopped again, somebody else wrote to it, or it cannot
    // go on for this reason.
    how: z.enum(["on", "again", "changed", "ended"]),
    reason: text.optional(),
  }),
]);

export type BlockEvent = z.infer<typeof blockEvent>;

export const block = z.object({
  // The launch of who looks, which is the proof that it started. Nobody looked when Ducky
  // started the agent again.
  id: z.uuid(),
  step: blockedStep,
  // The launch of its reviewer. Only at the review in Ducky, where several can work.
  launch: z.uuid().optional(),
  // The blocked agent, and when it last did something.
  agentId: resourceId,
  updatedAt: text,
  at,
  // What the agent wrote at the end of its turn, and why Ducky did not go on.
  said: text,
  why: text,
  // Its tool says that the turn failed.
  failed: z.literal(true).optional(),
  // Its design cannot work and nobody changes it, so only the owner answers it.
  design: z.literal(true).optional(),
  // Absent until then, and when there was none.
  answer: z
    .object({
      kind: z.enum(["answer", "ask"]),
      at,
      reason: text,
      message: text,
      question: text.optional(),
      because: askReason.optional(),
    })
    .optional(),
  events: z.array(blockEvent),
});

export type Block = z.infer<typeof block>;

// Who answers a blocked agent in a checkout. Not a part of its workflow, as who merges.
export const answering = z.object({
  sourceId: resourceId,
  by: z.enum(["you", "lead"]),
});

export type Answering = z.infer<typeof answering>;
