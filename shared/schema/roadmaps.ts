import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { corrects } from "./finding-kinds.ts";
import { chooser } from "./reviewer-choice.ts";
import { approvedLaunch, instructionLimit, instructions } from "./launch.ts";
import { planState } from "./plans.ts";
import { profiles } from "./profiles.ts";
import { reviewRule } from "./rules.ts";
import { taskId } from "./tasks.ts";

// The page calls it a plan. Here `plan` is already one planned start, so the plan that
// the lead of a project proposes, and that the owner approves once, is a roadmap.

// The steps that are not over. Those that are done or left out do not count, so a plan can
// hold more.
export const stepLimit = 30;

export const reasonLimit = 300;

// The name that the lead gives to a step, so that other steps can wait for it.
export const stepKey = text.regex(/^[a-z0-9][a-z0-9-]{0,39}$/);

// From the weakest to the strictest. "finished" is the end of the agent that does the task.
// "code" is its committed work, which can still change. "merged" is the merge of its pull
// request, which can be open later than the approval.
export const until = z.enum(["finished", "code", "merged"]);

export type Until = z.infer<typeof until>;

// Without a limit, because a step can also wait for those that are over.
const after = z.array(z.strictObject({ step: stepKey, until }));

export type After = z.infer<typeof after>;

const direction = instructions.trim().max(instructionLimit.project);

const reason = text
  .trim()
  .min(1)
  .max(reasonLimit)
  .regex(/^[^\x00-\x1f]*$/u);

// What the lead says of a step.
export const proposedStep = z.strictObject({
  key: stepKey,
  taskId,
  // The teammate.
  botId: z.uuid(),
  // What it does, when it can do several things on a task. Absent means the first one.
  use: z.enum(profiles.map((p) => p.id)).optional(),
  direction: direction.default(""),
  reason,
  // It starts once all of them are done. Empty means at once.
  after: after.default([]),
  // Why this task needs no design, in a project whose tasks start with one.
  without: reason.optional(),
});

export type ProposedStep = z.infer<typeof proposedStep>;

// What the lead sends. It takes the place of its earlier one that waits for an answer.
export const proposal = z.strictObject({
  // The refusal of a long one says how many to remove, so this accepts it.
  steps: z.array(proposedStep).min(1),
  // Goes to an agent at rest when the owner approves, and never later.
  message: z
    .strictObject({
      agentId: resourceId,
      text: direction.min(1),
      reason,
    })
    .optional(),
});

export type Proposal = z.infer<typeof proposal>;

const pull = z.object({ number: z.int().positive(), url: text });

const [waiting, stopped, unconfirmed] = planState.options;

export const stepState = z.discriminatedUnion("kind", [
  // Nothing started. These are the states of a planned start.
  waiting,
  stopped,
  unconfirmed,
  // Its agent started.
  z.object({ kind: z.literal("working"), note: text.optional() }),
  // Its workflow continues the work.
  z.object({ kind: z.literal("review"), note: text.optional() }),
  // Its pull request is open and nobody works on it. It waits for
  // the merge. With `here`, its work is on a branch of this Mac instead, or
  // of the computer with the name `on`.
  z.object({
    kind: z.literal("ready"),
    here: z.literal(true).optional(),
    on: text.optional(),
  }),
  z.object({ kind: z.literal("done") }),
  // It started and cannot go on without the owner. `told` when its workflow is already in
  // what needs the owner.
  z.object({
    kind: z.literal("held"),
    reason: text,
    told: z.literal(true).optional(),
  }),
  // The owner left it out. What waited for it goes on without it.
  z.object({ kind: z.literal("left") }),
]);

export type StepState = z.infer<typeof stepState>;

// Not strict, so the page gets a step of the storage without its launch.
const shownStep = z.object({
  ...proposedStep.shape,
  direction: text,
  // The title of its task.
  title: text,
  url: text,
  // The reviewers of its workflow that have a condition. They start by these rules, also
  // when those of the project change after the approval.
  rules: z.array(reviewRule).optional(),
  // The same for what its workflow corrects.
  corrects: corrects.optional(),
  // The same for who chooses its reviewers.
  chooses: chooser.optional(),
  // What is different since the lead proposed it, in sentences.
  changes: z.array(text),
  // Why it cannot be approved now.
  problem: text.optional(),
  state: stepState,
  // Since when it is in this kind of state. Absent for one from before this field.
  stateAt: z.iso.datetime().optional(),
  // Remembered, because its agent can work again, or be archived.
  finished: z.literal(true).optional(),
  pull: pull.optional(),
  // The request ID of its launch.
  launchId: z.uuid(),
  // The Architect that it starts with.
  designerId: z.uuid().optional(),
});

export type ShownStep = z.infer<typeof shownStep>;

const message = z.object({
  agentId: resourceId,
  // The title of the agent.
  title: text,
  text,
  reason: text,
  problem: text.optional(),
  state: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("waiting") }),
    // Ducky asked its tool, and has no answer. It never asks again.
    z.object({ kind: z.literal("unconfirmed") }),
    z.object({ kind: z.literal("sent") }),
    z.object({ kind: z.literal("failed"), reason: text }),
  ]),
});

export type RoadmapMessage = z.infer<typeof message>;

export const roadmapState = z.discriminatedUnion("kind", [
  // `revises` is the approved one whose waiting steps it takes the place of.
  z.object({ kind: z.literal("proposed"), revises: z.uuid().optional() }),
  z.object({
    kind: z.literal("refused"),
    at: z.iso.datetime(),
    // What the owner tells the lead.
    reason: text.optional(),
  }),
  z.object({ kind: z.literal("running"), at: z.iso.datetime() }),
  // The owner stopped it. The agents that started go on.
  z.object({ kind: z.literal("stopped"), at: z.iso.datetime() }),
  z.object({ kind: z.literal("done"), at: z.iso.datetime() }),
]);

const head = {
  id: z.uuid(),
  projectId: z.uuid(),
  createdAt: z.iso.datetime(),
  // Changes with everything that the owner approves.
  version: text,
  state: roadmapState,
};

// At most two for each project: one that the owner approved, and one that waits for an
// answer or that was refused.
export const shownRoadmap = z.object({
  ...head,
  steps: z.array(shownStep),
  message: message.optional(),
});

export type ShownRoadmap = z.infer<typeof shownRoadmap>;

export const step = shownStep
  .omit({ launchId: true, designerId: true })
  .extend({
    // As the owner approves it, with its workflow.
    launch: approvedLaunch,
    // Identifies the text of its task.
    digest: text.optional(),
    // When it began to wait.
    since: z.iso.datetime(),
    // Since when Ducky cannot check it.
    unseenSince: z.iso.datetime().optional(),
    // The owner tried it again, so it keeps the approved prompt.
    again: z.literal(true).optional(),
  });

export type Step = z.infer<typeof step>;

export const roadmap = z.object({
  ...head,
  steps: z.array(step),
  // When a step was last over. The 14 days of those that wait start again then.
  movedAt: z.iso.datetime().optional(),
  message: message.extend({ launch: approvedLaunch }).optional(),
});

export type Roadmap = z.infer<typeof roadmap>;

// The prompts of one version, which the page reads when the owner wants to see them.
export const roadmapPrompts = z.object({
  version: text,
  steps: z.array(
    z.object({
      key: stepKey,
      prompts: z.array(z.object({ title: text, prompt: text })),
    }),
  ),
  message: text.optional(),
});

export type RoadmapPrompts = z.infer<typeof roadmapPrompts>;

const seen = { id: z.uuid(), version: text.min(1).max(100) };

export const roadmapRequest = z.discriminatedUnion("type", [
  // The steps as the owner wants them. One that is missing is removed.
  z.strictObject({
    type: z.literal("edit"),
    ...seen,
    steps: z
      .array(
        proposedStep.pick({
          key: true,
          botId: true,
          use: true,
          direction: true,
          after: true,
          without: true,
        }),
      )
      .min(1)
      .max(stepLimit),
    // Keeps the message.
    message: z.boolean(),
  }),
  z.strictObject({ type: z.literal("approve"), ...seen }),
  z.strictObject({
    type: z.literal("refuse"),
    ...seen,
    reason: direction.optional(),
  }),
  z.strictObject({ type: z.literal("stop"), id: z.uuid() }),
  // For a step that needs the owner. `launchId` is the start that the page showed.
  z.strictObject({
    type: z.enum(["retry", "leave"]),
    id: z.uuid(),
    launchId: z.uuid(),
  }),
  // Takes one that ended, or that was refused, off the page.
  z.strictObject({ type: z.literal("dismiss"), id: z.uuid() }),
]);

export type RoadmapRequest = z.infer<typeof roadmapRequest>;
