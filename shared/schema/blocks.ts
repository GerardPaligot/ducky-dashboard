import { z } from "zod";
import { commitId, resourceId, text } from "./basics.ts";
import { askReason, inTalk, words } from "./checks.ts";
import { later } from "./later.ts";

// An agent that failed, or ended its turn, while its step is not done.

// Where its agent stopped. With `code`, it left no work to send. With `design`, no design.
export const blockedStep = z.enum([
  ...["design", "code", "commit", "review", "fix"],
  ...["update", "open", "conflicts", "final"],
] as const);

export type BlockedStep = z.infer<typeof blockedStep>;

// An agent that asks more inside its turn waits for the owner in its tool.
export const questionLimit = 10;

// Here because the schema of the bots needs `shared/designs.ts`, which shows this.
export const lookingNote = "The Chief of Staff is looking";

const given = {
  // Or what keeps the agent from going on.
  question: words,
  // For the blocked agent. When the owner decides, it is the recommendation.
  message: words,
  reason: words,
};

// What the Chief of Staff says to one question of a blocked agent.
export const reply = z.discriminatedUnion("answer", [
  z.strictObject({ answer: z.literal("answer"), ...given }),
  z.strictObject({ answer: z.literal("ask"), because: askReason, ...given }),
]);

export type Reply = z.infer<typeof reply>;

const replies = z.array(reply).min(1).max(questionLimit);

// What the agent of the Chief of Staff sends to Ducky, once: all its answers.
export const unblocking = z.strictObject({ answers: replies });

export type Unblocking = z.infer<typeof unblocking>;

// Or this, only after a final check sent the work back: the agent has nothing left to do. Its
// text says why. A new final check starts, and the agent gets nothing.
export const nothingLeft = z.strictObject({ nothingLeft: words });

export type NothingLeft = z.infer<typeof nothingLeft>;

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
    // With all the answers.
    text,
    // What the owner made of each answer. Absent when one text answers everything.
    answers: z.array(words).optional(),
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
    // Only with "on": who said that nothing is left to do, so a new final check follows.
    check: z.enum(["lead", "you"]).optional(),
    reason: text.optional(),
  }),
]);

export type BlockEvent = z.infer<typeof blockEvent>;

// Until format 23, one answer was for everything that an agent wrote.
const oldAnswer = z
  .object({
    kind: z.enum(["answer", "ask"]),
    at,
    ...{ reason: text, message: text },
    question: text.optional(),
    because: askReason.optional(),
  })
  .transform(({ at, because, kind, message, question, reason }) => {
    const asked = question ?? "What the agent wrote at the end of its turn";
    const given = { question: asked, message, reason };
    return {
      at,
      answers: [
        kind === "ask"
          ? { answer: kind, because: because ?? "scope", ...given }
          : { answer: kind, ...given },
      ] as Reply[],
    };
  });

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
  // It asked inside its turn, and waits there. Its tool gives the ID and takes the answers,
  // one for each question.
  asked: z.object({ id: text, questions: z.array(text).min(1) }).optional(),
  // Its design cannot work and nobody changes it, so only the owner answers it.
  design: z.literal(true).optional(),
  // Where its task waits, when the step does not say it. Only for work that has nothing to send
  // when Ducky asks for its pull request. An older release drops this and the next one.
  place: z.literal("open").optional(),
  // How often it came back while its agent did nothing, and when it last did.
  back: z.object({ times: z.int().positive(), at }).optional(),
  // What the final check read that sent the work back. Only at that step.
  commit: commitId.optional(),
  // The Chief of Staff said so, instead of an answer. An older release drops it.
  nothingLeft: z.object({ at, reason: words }).optional(),
  // Absent until then, and when there was none.
  answer: z.union([z.object({ at, answers: replies }), oldAnswer]).optional(),
  // The owner answers first. An older release drops it.
  later: later.optional(),
  events: z.array(blockEvent),
});

export type Block = z.infer<typeof block>;

// Who answers a blocked agent: the choice of a checkout, or the one of a team. Not a part
// of its workflow, as who merges. Every checkout in Ducky has one, except when it follows
// the first team and does as that one: for an older release, no record means just that.
export const answering = z.object({
  sourceId: resourceId,
  // With "later", the Chief of Staff answers when the owner did not. An older release reads
  // it as the owner, see `server/storage/checks.ts`.
  by: z.enum(["you", "later", "lead"]),
  // Ducky wrote it, and the owner chose nothing for this checkout: it does as its team, or
  // the owner answers without a team. An older release reads it without this, as the owner.
  first: z.literal(true).optional(),
});

export type Answering = z.infer<typeof answering>;

// With `team`, a checkout does as its team.
export const answererChoice = z.enum(["team", ...answering.shape.by.options]);

export type AnswererChoice = z.infer<typeof answererChoice>;
