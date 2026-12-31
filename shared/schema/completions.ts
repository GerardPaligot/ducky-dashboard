import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { askReason, words } from "./checks.ts";
import { goal } from "./goals.ts";
import { evaluated, evaluationFields } from "./ideas.ts";
import { queue } from "./limits.ts";

// The end of a task that needs no pull request: what its agent answered, what the final check
// said about it, and who completed the task.

export const resultLimit = 4000;

// What the agent found. Ducky can publish it as a comment.
export const resultWords = text
  .trim()
  .min(1)
  .max(resultLimit)
  .regex(/^[^\0]*$/u);

// What an agent sends to Ducky before it ends, once.
export const ending = z.discriminatedUnion("answer", [
  z.strictObject({
    answer: z.literal("finished"),
    result: resultWords,
    // The comment of the task where the agent already wrote it, with permission.
    comment: z.url().max(500).optional(),
  }),
  z.strictObject({
    answer: z.literal("ask"),
    because: askReason,
    question: words,
    // What the agent would do.
    recommend: words,
  }),
  // Only from the agent that evaluates an idea, and never `finished`.
  evaluated,
]);

export type Ending = z.infer<typeof ending>;

// What the owner can do with a question of the check, with one click.
const advice = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("complete") }),
  // For the agent. The owner can change it.
  z.strictObject({ do: z.literal("send"), message: words }),
]);

export type CompletionAdvice = z.infer<typeof advice>;

// What the check sends to Ducky, once.
export const judgement = z.discriminatedUnion("answer", [
  z.strictObject({ answer: z.literal("complete"), reason: words }),
  // The reason says what is missing, for the agent.
  z.strictObject({ answer: z.literal("back"), reason: words }),
  // The reason says what is left. On that day the task needs the owner.
  z.strictObject({
    answer: z.literal("keep"),
    reason: words,
    until: z.iso.date().optional(),
  }),
  z.strictObject({
    answer: z.literal("ask"),
    because: askReason,
    question: words,
    reason: words,
    recommend: advice,
  }),
]);

export type Judgement = z.infer<typeof judgement>;

const at = z.iso.datetime();

// What happened, in order. The last one says where the task is.
export const completionEvent = z.discriminatedUnion("kind", [
  z.object({
    ...{ kind: z.literal("finished"), at, result: resultWords },
    comment: z.url().optional(),
  }),
  z.object({
    ...{ kind: z.literal("question"), at, because: askReason },
    ...{ question: words, recommend: words },
  }),
  // Its agent tested if the idea is worth it. The task stays open, and nobody checks this.
  z.object({ kind: z.literal("evaluated"), at, ...evaluationFields }),
  // The owner read the evaluation, and leaves the task open.
  z.object({ kind: z.literal("left"), at }),
  // Its agent ended without an answer that Ducky can read.
  z.object({ kind: z.literal("silent"), at, reason: text }),
  // The agent gets the answer of the owner, or what the check found missing. Its launch
  // record is the proof that it was sent.
  z.object({
    ...{ kind: z.literal("sent"), at, by: z.enum(["you", "check"]) },
    ...{ requestId: z.uuid(), text: words },
    // The owner corrects what the agent understood, and answers no question.
    about: z.literal("goal").optional(),
  }),
  // The conversation of the task gets the check. `digest` is the text of the task that it is
  // about, and `reopened` when the task was open again before.
  z.object({
    ...{ kind: z.literal("checking"), at, requestId: z.uuid() },
    digest: z.string(),
    reopened: z.literal(true).optional(),
  }),
  z.object({
    ...{ kind: z.literal("judged"), at, requestId: z.uuid() },
    answer: z.enum(["complete", "back", "keep", "ask"]),
    reason: words,
    until: z.iso.date().optional(),
    because: askReason.optional(),
    question: words.optional(),
    recommend: advice.optional(),
  }),
  // The owner decides, whatever the answers were. `digest` is the text of the task that they
  // then read, and `unwritten` when the comment that the agent names is not there.
  z.object({
    ...{ kind: z.literal("asked"), at, reason: text },
    digest: z.string().optional(),
    unwritten: z.literal(true).optional(),
  }),
  // The agent works again after its question, because the owner answered in its conversation.
  z.object({ kind: z.literal("answered"), at }),
  // The owner completes it. An empty comment is no comment.
  z.object({
    ...{ kind: z.literal("approved"), at },
    comment: z.string().max(resultLimit * 2),
  }),
  // Ducky asked the code service to close it, which can have happened.
  z.object({ kind: z.literal("closing"), at }),
  z.object({
    ...{ kind: z.literal("completed"), at },
    by: z.enum(["ducky", "you", "elsewhere"]),
    comment: z.url().optional(),
  }),
  // The owner stopped it, or went on.
  z.object({ kind: z.literal("stopped"), at }),
  z.object({ kind: z.literal("resumed"), at }),
  // Newer work on the task took its place.
  z.object({
    ...{ kind: z.literal("over"), at, reason: text },
    // The owner started the work after the evaluation of the idea.
    chose: z.literal("start").optional(),
  }),
]);

export type CompletionEvent = z.infer<typeof completionEvent>;

export const completion = z.object({
  // The launch of the agent.
  id: z.uuid(),
  projectId: z.uuid(),
  taskId: resourceId,
  title: text,
  createdAt: at,
  // The text of the task at the start, only for the evaluation of an idea.
  digest: text.optional(),
  events: z.array(completionEvent),
  // What the agent understood of its task, the last one last. An older release leaves it out.
  goals: z.array(goal).optional(),
  // Why nothing happens now.
  hold: z
    .object({
      note: text.optional(),
      // Only the owner can end it.
      you: z.literal(true).optional(),
      // Other work on the task goes on, so it stays open.
      busy: z.literal(true).optional(),
      // The turn that asked the question ended, and whether it left the worktree clean.
      rested: z.literal(true).optional(),
      clean: z.literal(true).optional(),
      queue: queue.optional(),
      // Since when something else than the owner or other work holds it back.
      since: at.optional(),
    })
    .optional(),
  // It comes from a copy of the database, so what it did since is not known.
  restored: z.literal(true).optional(),
});

export type Completion = z.infer<typeof completion>;

export const shownCompletion = completion.extend({
  // An agent of an older release ended, and nobody told Ducky what it found.
  unread: z.literal(true).optional(),
  // The comment that Ducky would write, for the owner to read.
  comment: z.string().optional(),
  // It ended, and its long texts are only there when somebody reads them.
  cut: z.literal(true).optional(),
  // The end of a task that was split. No agent gets a message about it.
  split: z.literal(true).optional(),
});

export type ShownCompletion = z.infer<typeof shownCompletion>;

// `at` is the last event that the owner saw, so that a click never answers another one.
export const completionRequest = z.discriminatedUnion("type", [
  z.strictObject({
    ...{ type: z.literal("complete"), id: z.uuid(), at },
    comment: z.string().max(resultLimit * 2),
  }),
  z.strictObject({
    ...{ type: z.literal("send"), id: z.uuid(), at },
    text: words,
  }),
  z.strictObject({
    type: z.enum(["stop", "resume", "leave"]),
    id: z.uuid(),
    at,
  }),
]);

export type CompletionRequest = z.infer<typeof completionRequest>;
