import { z } from "zod";
import { computerId } from "../places.ts";
import { id } from "./basics.ts";
import { chatRequest } from "./chats.ts";
import { commenter } from "./comments.ts";
import { compassKind, compassLine } from "./compass.ts";
import { gardenCleanup } from "./garden.ts";
import { approvedLaunch, instructions, launchRequest } from "./launch.ts";
import { reviewPlace } from "./local.ts";
import { condition } from "./plans.ts";
import { lessonRule } from "./lessons.ts";
import { publishRequest } from "./publish.ts";
import { pr } from "./pulls.ts";
import { action } from "./runs.ts";
import { teamLesson } from "./team-lessons.ts";
import { writtenRequest } from "./written.ts";

// What the page chose, for the prompts that the service writes. Each part is what the click
// sends later, without its prompts.

// What the owner can change about who continues the work.
const teamChoices = z.strictObject({
  // Whether the workflow of the project continues it at all.
  follow: z.boolean(),
  // The reviewers that the owner put in or left out for this task, by ID.
  chosen: z.record(z.string(), z.boolean()),
  // Those that the owner wants in any case, and those that were turned on by hand.
  always: z.array(z.uuid()),
  byHand: z.array(z.uuid()),
  // Whether it has the final check, and whether the owner merges this task.
  checked: z.boolean(),
  byYou: z.boolean(),
  // Where its bots review. The setting decides, until the owner does it here.
  place: reviewPlace.shape.in.optional(),
});

export type TeamChoices = z.infer<typeof teamChoices>;

// The random IDs of a start. One that is sent again keeps them, so nothing starts twice.
const stepIds = z.strictObject({
  ...{ commit: z.uuid(), open: z.uuid(), fix: z.uuid() },
  conflicts: z.array(z.uuid()),
  // By the ID of the reviewer.
  review: z.record(z.string(), z.uuid()),
});

export type StepIds = z.infer<typeof stepIds>;

// A start as the owner chose it, before anybody wrote a prompt.
export const unwritten = z.strictObject({
  launch: launchRequest,
  // The one that writes the design that comes first.
  designer: launchRequest.optional(),
  undesigned: approvedLaunch.shape.undesigned,
  // Who continues it, with who posts its reviews. Absent when nobody can.
  team: z
    .strictObject({
      choices: teamChoices,
      ids: stepIds,
      comments: commenter.optional(),
    })
    .optional(),
  // Two agents read the task first.
  refine: z.boolean().optional(),
  // It starts later.
  awaited: condition.optional(),
  // The plan that it takes the place of, and the design that it challenges.
  ...{ replaces: z.uuid().optional(), challenges: z.uuid().optional() },
});

export type Unwritten = z.infer<typeof unwritten>;

// A proposal that the owner wants to talk about.
export const proposal = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cleanup"), value: gardenCleanup }),
  z.object({ kind: z.literal("rule"), value: lessonRule }),
  z.object({ kind: z.literal("line"), of: compassKind, value: compassLine }),
  // Nothing else of it, because its rules are from other projects.
  z.object({
    kind: z.literal("teamLesson"),
    value: teamLesson.pick({ id: true, text: true }),
  }),
]);

// What a conversation gets: the words of the owner, an idea, or a question about a proposal.
const words = z.union([
  instructions,
  z.strictObject({ idea: instructions }),
  z.strictObject({ about: proposal, question: instructions }),
]);

export type Words = z.infer<typeof words>;

const [start, ask] = chatRequest.options;
const [run] = action.options;

export const promptsRequest = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("start"),
    ...unwritten.shape,
    // The work that the owner writes in the form, which nobody saved yet.
    written: writtenRequest.optional(),
  }),
  z.strictObject({
    kind: z.literal("run"),
    request: run.omit({ prompt: true }),
    computer: computerId.optional(),
  }),
  z.strictObject({
    kind: z.literal("publish"),
    request: publishRequest.omit({ prompt: true }),
  }),
  z.strictObject({
    kind: z.literal("chat"),
    request: z.discriminatedUnion("type", [
      start.omit({ prompt: true, instructions: true }),
      ask.omit({ prompt: true, instructions: true }),
    ]),
    words,
  }),
  // What the field of a run on a pull request says before the owner writes there.
  z.strictObject({
    kind: z.literal("first"),
    pull: z.strictObject(pr.pick({ url: true, headRefOid: true }).shape),
  }),
  // What the owner gives to a conversation that Ducky did not start.
  z.strictObject({
    kind: z.literal("rules"),
    projectId: z.uuid(),
    bot: z.uuid().optional(),
  }),
]);

export type PromptsRequest = z.infer<typeof promptsRequest>;

// The prompts in the order of the work, and the request that the click sends as it is.
export const promptsAnswer = z.object({
  prompts: z.array(
    z.object({
      ...{ id, name: z.string(), text: z.string() },
      // How many characters it has over its limit.
      excess: z.number(),
    }),
  ),
  call: z
    .looseObject({ kind: z.string(), request: z.looseObject({}) })
    .optional(),
});
