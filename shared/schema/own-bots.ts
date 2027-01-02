import { z } from "zod";
import { lineLimit, oneLineOf, text } from "./basics.ts";
import { approvedLaunch } from "./launch.ts";
import { queue } from "./limits.ts";
import { ownJob, ownPlace } from "./own-job.ts";
import { planState } from "./plans.ts";
import { taskId } from "./tasks.ts";

// The bots with a job that the owner wrote: what happened in a project, what the Chief of
// Staff answered about it, and what started.

const at = z.iso.datetime();

export const eventKinds = [
  ...(["task-new", "task-blocked", "task-closed"] as const),
  ...(["agent-finished", "agent-failed", "agent-asks"] as const),
  ...(["review-findings", "check-failed"] as const),
  ...(["pull-opened", "pull-merged", "pull-closed"] as const),
  ...(["ci-failed", "ci-passed"] as const),
  ...(["main-broken", "main-repaired"] as const),
  ...(["plan-over", "script"] as const),
] as const;

export type EventKind = (typeof eventKinds)[number];

export const eventTextLimit = 200;

export const projectEvent = z.object({
  kind: z.enum(eventKinds),
  task: taskId.optional(),
  pull: z.int().positive().optional(),
  title: text.max(eventTextLimit),
  detail: text.max(eventTextLimit).optional(),
  launch: z.uuid().optional(),
  // The own bots that led to it. None of them starts for it.
  causes: z.array(z.uuid()),
  // The type of the event of a script. Its title is the same, and its detail is the text, which
  // anybody can have written.
  script: text.optional(),
});

export type ProjectEvent = z.infer<typeof projectEvent>;

// As it is saved. The numbers only go up, so a cursor says what was read.
export type SavedEvent = ProjectEvent & { id: number; at: string };

// What a start is about: "task:<id>", "pull:<number>" or "project".
export const subject = text.min(1).max(300);

const because = oneLineOf(lineLimit);

const eventIds = z.array(z.int().positive());

// What the Chief of Staff sends. `own-question.ts` says each problem that this cannot see.
export const ownAnswer = z.strictObject({
  starts: z
    .array(
      z.strictObject({
        bot: z.uuid(),
        on: subject,
        events: eventIds.min(1).max(100),
        why: because,
      }),
    )
    .max(500),
  no: z.array(z.strictObject({ bot: z.uuid(), why: because })).max(1000),
});

export type OwnAnswer = z.infer<typeof ownAnswer>;

export const ownQuestion = z.object({
  // The request ID of its launch.
  id: z.uuid(),
  projectId: z.uuid(),
  createdAt: at,
  events: eventIds,
  bots: z.array(
    z.object({
      ...{ id: z.uuid(), name: text, when: text },
      ...{ on: ownPlace, writes: z.boolean() },
    }),
  ),
  // What each bot can start on.
  subjects: z.record(z.uuid(), z.array(subject)),
  // The owner tries a sentence. Nothing starts.
  trial: z.literal(true).optional(),
  // The one that had no answer, which this one repeats.
  again: z.uuid().optional(),
  state: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("waiting"),
      note: text.optional(),
      queue: queue.optional(),
    }),
    z.object({ kind: z.literal("working"), at }),
    z.object({ kind: z.literal("answered"), at }),
    z.object({ kind: z.literal("failed"), at, reason: text }),
  ]),
  answer: ownAnswer.optional(),
  // What it said, to know a second try after a lost response.
  sent: text.optional(),
  // The commit that its agent starts from.
  commit: text.optional(),
  // Nothing of its agent is left to remove.
  cleared: z.literal(true).optional(),
});

export type OwnQuestion = z.infer<typeof ownQuestion>;

export const ownStart = z.object({
  // The request ID of its launch.
  id: z.uuid(),
  projectId: z.uuid(),
  botId: z.uuid(),
  on: subject,
  by: z.enum(["chief", "you"]),
  why: text,
  events: eventIds,
  // The own bots that led to it, with its own.
  causes: z.array(z.uuid()),
  createdAt: at,
  startedAt: at.optional(),
  // When nothing but the queue of Ducky held it back any more.
  plannedAt: at.optional(),
  // Always work that Ducky wrote, never the task in `on`.
  taskId: taskId.optional(),
  // The real task, when nobody else may work on it at the start.
  aloneOn: taskId.optional(),
  // The tasks of its events. Each one can be from outside.
  sources: z.array(taskId).optional(),
  // A pull request from a fork led to it, or Ducky could not read that.
  fork: z.literal(true).optional(),
  request: approvedLaunch.optional(),
  state: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("asks") }),
    z.object({
      kind: z.literal("held"),
      because: z.enum(["limit", "paused", "unread"]),
      note: text,
    }),
    z.object({ kind: z.literal("planned"), plan: planState }),
    z.object({ kind: z.literal("working") }),
    z.object({ kind: z.literal("over"), at, reason: text.optional() }),
  ]),
});

export type OwnStart = z.infer<typeof ownStart>;

// A sentence that the owner tries before a bot has it.
export const triedSentence = {
  ...{ name: oneLineOf(60), when: ownJob.shape.when.unwrap(), on: ownPlace },
};

export const ownBotsRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("pause"),
    bot: z.uuid(),
    paused: z.boolean(),
  }),
  z.strictObject({ type: z.literal("start"), bot: z.uuid(), on: subject }),
  z.strictObject({ type: z.literal("allow"), id: z.uuid() }),
  z.strictObject({ type: z.literal("refuse"), id: z.uuid() }),
  z.strictObject({
    ...{ type: z.literal("try"), projectId: z.uuid() },
    ...{ ...triedSentence, writes: z.boolean() },
  }),
]);

export type OwnBotsRequest = z.infer<typeof ownBotsRequest>;

export const shownOwnBots = z.object({
  // The first value of "Ask me" in the form.
  asks: z.boolean(),
  paused: z.array(z.uuid()),
  // What did not start yet.
  waiting: z.array(
    ownStart.pick({
      ...{ id: true, projectId: true, botId: true, on: true },
      ...{ why: true, state: true, createdAt: true },
    }),
  ),
  // The last question of a project, when nobody answered it twice.
  failed: z.array(z.object({ projectId: z.uuid(), at, reason: text })),
});

export type ShownOwnBots = z.infer<typeof shownOwnBots>;

// The page of one bot.
export const ownHistory = z.object({
  starts: z.array(ownStart.omit({ request: true })),
  refusals: z.array(z.object({ at, why: text })),
});

export type OwnHistory = z.infer<typeof ownHistory>;

export const projectSkills = z.array(
  z.object({ name: text, schedule: text.optional() }),
);

export type ProjectSkill = z.infer<typeof projectSkills>[number];

// A trial. Without an event in its days, no model was asked.
export const ownTrial = ownQuestion
  .pick({ id: true, state: true, answer: true })
  .extend({
    events: z.array(
      projectEvent
        .pick({ kind: true, task: true, pull: true, title: true })
        .extend({ id: z.int(), at }),
    ),
  });

export type OwnTrial = z.infer<typeof ownTrial>;
