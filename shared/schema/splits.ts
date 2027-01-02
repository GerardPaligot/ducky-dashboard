import { z } from "zod";
import { text } from "./basics.ts";
import { corrects } from "./finding-kinds.ts";
import { always, approvedLaunch } from "./launch.ts";
import { chooser } from "./reviewer-choice.ts";
import { step, stepKey } from "./roadmaps.ts";
import { reviewRule } from "./rules.ts";
import { taskId } from "./tasks.ts";

// A big task that becomes a few sub tasks before anybody writes code. They exist only in
// Ducky. The page calls one a sub task, and here it is a part.

export const partLimits = { least: 2, most: 5 };

export const goalLimit = 600;

// From how many criteria the form suggests it.
export const refineFrom = 20;

export const splitUses = ["task-researcher", "task-splitter"] as const;

const line = (longest: number) =>
  text
    .trim()
    .min(1)
    .max(longest)
    .regex(/^[^\x00-\x1f\x7f\u2028\u2029]*$/u);

const longText = (longest: number) =>
  text
    .trim()
    .min(1)
    .max(longest)
    .regex(/^[^\0]*$/u);

const title = line(200);
const goal = longText(goalLimit);

const partCriteria = z
  .array(
    z.strictObject({
      text: line(300),
      // The numbers of the criteria of the task that it is about.
      covers: z.array(z.int().positive()).max(100),
    }),
  )
  .min(1)
  .max(12);

const notIncluded = z.array(line(200)).max(5);

// What the agents and the owner say about a part.
export const proposedPart = z.strictObject({
  title,
  goal,
  criteria: partCriteria,
  notIncluded: notIncluded.default([]),
  // Why it can run beside the one before it.
  alongside: line(300).optional(),
});

export type ProposedPart = z.infer<typeof proposedPart>;

const question = z.strictObject({
  question: line(500),
  choices: z.array(line(300)).min(2).max(4),
  // Which choice, as it is in the list.
  recommend: line(300),
});

const found = z.object({
  findings: longText(6000),
  vague: z.array(line(500)).max(20),
  unknown: z.array(line(500)).max(20),
  questions: z.array(question).max(3),
  answers: z.array(line(1000)).optional(),
});

export type Found = z.infer<typeof found>;

// For a task whose list Ducky cannot read.
const readCriteria = z.array(line(1000)).min(1).max(40).optional();

export const foundAnswer = z.strictObject({
  answer: z.literal("found"),
  ...found.omit({ answers: true }).shape,
  vague: found.shape.vague.default([]),
  unknown: found.shape.unknown.default([]),
  questions: found.shape.questions.default([]),
  criteria: readCriteria,
});

export const splitAnswer = z.strictObject({
  answer: z.literal("split"),
  // Absent is a problem that its refusal names with the others.
  goal: goal.optional(),
  // The refusal of too many or too few says it, so this accepts them.
  parts: z.array(proposedPart).max(50),
  criteria: readCriteria,
});

export const wholeAnswer = z.strictObject({
  answer: z.literal("whole"),
  reason: line(300),
  criteria: readCriteria,
});

export type FoundAnswer = z.infer<typeof foundAnswer>;
export type SplitAnswer = z.infer<typeof splitAnswer>;
export type WholeAnswer = z.infer<typeof wholeAnswer>;

// What the planner needs of every start of a split. The same as in a plan.
export const walkStep = step.pick({
  ...{ key: true, taskId: true, title: true, after: true, launch: true },
  ...{ state: true, since: true, stateAt: true, finished: true, pull: true },
  ...{ again: true, unseenSince: true, afterPlans: true },
});

export type WalkStep = z.infer<typeof walkStep>;

const partFields = {
  goal,
  criteria: partCriteria,
  notIncluded,
  alongside: line(300).optional(),
  // The owner turned a design on for it.
  design: z.literal(true).optional(),
};

export const part = walkStep.extend(partFields);

export type Part = z.infer<typeof part>;

export const splitState = z.discriminatedUnion("kind", [
  // The Assistant works.
  z.object({ kind: z.literal("research"), at: z.iso.datetime() }),
  // The owner answers.
  z.object({ kind: z.literal("questions"), at: z.iso.datetime() }),
  // The Architect works.
  z.object({ kind: z.literal("splitting"), at: z.iso.datetime() }),
  // The owner decides. Without parts, the Architect says why the task stays whole.
  z.object({ kind: z.literal("proposed"), at: z.iso.datetime() }),
  z.object({
    ...{ kind: z.literal("failed"), at: z.iso.datetime() },
    during: z.enum(["research", "splitting"]),
    reason: text,
  }),
  // The whole task waits for its start, or needs the owner. `build` says which.
  z.object({ kind: z.literal("whole"), at: z.iso.datetime() }),
  z.object({
    ...{ kind: z.literal("running"), at: z.iso.datetime() },
    // The version that the owner approved.
    approved: z.int(),
  }),
  // Every part is over, and the completion of the task decides.
  z.object({ kind: z.literal("ending"), at: z.iso.datetime() }),
  z.object({
    ...{ kind: z.literal("over"), at: z.iso.datetime() },
    how: z.enum(["done", "whole", "stopped"]),
  }),
]);

export type SplitState = z.infer<typeof splitState>;

const head = {
  id: z.uuid(),
  projectId: z.uuid(),
  taskId,
  title: text,
  createdAt: z.iso.datetime(),
  // Changes with the texts, the order and the state, and not with the state of one step.
  version: z.int().positive(),
  criteria: z.array(z.object({ n: z.int().positive(), text })),
  found: found.optional(),
  // The launches of the agents that prepared it before the last ones. Their work is over.
  earlier: z.array(z.uuid()).optional(),
  // What the owner asked to change in the proposal.
  again: text.optional(),
  // The goal of the whole task, from the Architect.
  goal: goal.optional(),
  whyWhole: text.optional(),
  // The new digest of the task, while the owner did not answer.
  changed: text.optional(),
  state: splitState,
};

export const split = z.object({
  ...head,
  // Of the task that the owner last accepted.
  digest: text,
  // The launch that the form sent, so that a second click is known.
  asked: z.uuid(),
  // When a step was last over, or when the owner accepted a changed task. The 14 days of
  // those that wait start again then.
  movedAt: z.iso.datetime().optional(),
  // The whole task, as the form would start it.
  build: walkStep,
  always,
  byHand: always,
  rules: z.array(reviewRule).optional(),
  corrects: corrects.optional(),
  chooses: chooser.optional(),
  research: walkStep.optional(),
  propose: walkStep.optional(),
  parts: z.array(part),
  // The last answer of an agent, so that the same one again is known after a lost response.
  answered: z.object({ launchId: z.uuid(), digest: text }).optional(),
  // The digest of the last click that changed it, for the same reason.
  clicked: text.optional(),
});

export type Split = z.infer<typeof split>;

// Not strict, so the page gets a step of the storage without its launch.
const shownStep = walkStep
  .omit({ launch: true, again: true, unseenSince: true })
  .extend({
    // The request ID of its launch.
    launchId: z.uuid(),
    botId: z.uuid().optional(),
    // The Architect that it starts with.
    designerId: z.uuid().optional(),
  });

export const shownPart = shownStep.extend(partFields);

export type ShownPart = z.infer<typeof shownPart>;

export const shownSplit = z.object({
  ...head,
  build: shownStep,
  research: shownStep.optional(),
  propose: shownStep.optional(),
  parts: z.array(shownPart),
});

export type ShownSplit = z.infer<typeof shownSplit>;

const seen = { id: z.uuid(), version: z.int().positive() };

// What the owner can change about a part.
export const partChange = {
  ...{ title, goal, criteria: partCriteria, notIncluded },
  design: z.boolean(),
};

export const splitRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    launch: approvedLaunch,
    ...{ always, byHand: always },
  }),
  z.strictObject({
    type: z.literal("answer"),
    ...seen,
    answers: z.array(line(1000)).min(1).max(3),
  }),
  z.strictObject({ type: z.literal("goal"), ...seen, goal }),
  z.strictObject({
    type: z.literal("edit"),
    ...{ ...seen, key: stepKey, ...partChange },
  }),
  // With the part after it.
  z.strictObject({ type: z.literal("merge"), ...seen, key: stepKey }),
  z.strictObject({ type: z.literal("remove"), ...seen, key: stepKey }),
  z.strictObject({
    type: z.literal("move"),
    ...{ ...seen, key: stepKey, to: z.enum(["up", "down"]) },
  }),
  z.strictObject({ type: z.literal("again"), ...seen, text: longText(2000) }),
  z.strictObject({ type: z.literal("approve"), ...seen }),
  z.strictObject({ type: z.literal("whole"), ...seen }),
  z.strictObject({ type: z.literal("stop"), ...seen }),
  // The changed task that the owner saw.
  z.strictObject({ type: z.literal("goOn"), ...seen, digest: text }),
  // `launchId` is the start that the page showed.
  z.strictObject({
    type: z.literal("retry"),
    ...{ id: z.uuid(), launchId: z.uuid() },
  }),
  z.strictObject({
    type: z.literal("leave"),
    ...{ id: z.uuid(), launchId: z.uuid() },
  }),
]);

export type SplitRequest = z.infer<typeof splitRequest>;
