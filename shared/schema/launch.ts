import { firstTool } from "../../services/index.ts";
import { z } from "zod";
import { accountId } from "./accounts.ts";
import { commitId, id, resourceId, text } from "./basics.ts";
import { computerId } from "../places.ts";
import { commenter } from "./comments.ts";
import { part } from "./parts.ts";
import { profiles } from "./profiles.ts";
import { taskId } from "./tasks.ts";
import { orchestratorId, provider } from "./tools.ts";

// An ID can name a place too, such as "ollama/model:latest".
const optionId = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9._:\/@+\[\]-]{0,127}$/);

export const launchModels = z.array(
  z.object({
    id: optionId,
    model: text.min(1).max(256),
    thinkingOptionIds: z.array(optionId),
    defaultThinkingOptionId: optionId.nullish(),
  }),
);

export type LaunchModel = z.infer<typeof launchModels>[number];

export const launchSettings = z
  .strictObject({
    provider,
    model: optionId.optional(),
    reasoning: optionId.optional(),
  })
  .refine(({ model, reasoning }) => !reasoning || !!model);

const launchFields = {
  requestId: z.uuid(),
  orchestrator: orchestratorId,
  projectId: z.uuid(),
  taskId: taskId.optional(),
  existingAgentId: id.optional(),
  // The checkout path of a worktree to share, instead of a new one.
  worktreeId: resourceId.optional(),
  // Where the work is. Absent for this Mac. Everything that follows it is there too.
  computer: computerId.optional(),
  profile: z.enum(profiles.map((p) => p.id)),
  ...launchSettings.shape,
  prNumber: z.int().positive().optional(),
  revision: commitId.optional(),
  // The broken commit of the default branch that it repairs, instead of a task.
  repair: commitId.optional(),
  // The proposals whose accepted rules it writes, instead of a task.
  lessons: z.uuid().optional(),
  // Present when `lessons` is the ID of an accepted cleanup.
  cleanup: z.literal(true).optional(),
};

export const instructionLimit = { project: 4096, global: 8192 };

// One with a task that only Ducky has holds its text too, with a quote before each line. A
// text of only empty lines is three times as long there. `opens` is for an agent that opens its
// pull request itself, and also gets the rules for the name of its branch.
// `chat` has room for the longest instructions and the longest question.
export const promptLimit = {
  ...{ project: 13_312, opens: 15_360, global: 12_288 },
  ...{ chat: 18_432, written: 22_016 },
};

export const instructions = text.regex(/^[^\0]*$/u);

// An older release cannot read a bot with a longer one.
export const formatLimit = 8192;

// What a design must look like.
export const format = instructions.trim().min(1).max(formatLimit);

// The bot that starts the agent, with its instructions as the form showed them. A
// plan keeps them when the bot changes.
export const launchedBot = z.strictObject({
  id: z.uuid(),
  instructions: instructions.max(instructionLimit.project),
});

// Identifies the text of a file, such as a design.
export const version = text.regex(/^[a-f0-9]{64}$/);

export const launchRequest = z.strictObject({
  ...launchFields,
  // Its part in the design of a task. The designer writes it in this format. The builder
  // follows it, or works in the same worktree without it. A teammate challenges the
  // version that the page showed.
  design: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("write"), format }),
      z.strictObject({ kind: z.literal("follow") }),
      z.strictObject({ kind: z.literal("without") }),
      z.strictObject({ kind: z.literal("challenge"), version }),
    ])
    .optional(),
  // Absent for an agent that no bot starts.
  bot: launchedBot.optional(),
  // What the form showed. Its presence lets the reviewer post comments.
  comments: commenter.optional(),
  account: accountId.optional(),
  includeRelated: z.boolean().optional(),
  instructions: instructions.max(instructionLimit.project),
});

export type LaunchRequest = z.infer<typeof launchRequest>;

// `launch` knows the shorter limit of the other tasks.
const prompt = text.min(1).max(promptLimit.written);

// How many times Ducky fixes the conflicts of one pull request.
export const conflictLimit = 3;

// How many bots can review one pull request at most. Each project has its own number.
export const mostReviewers = 10;

// Absent when nobody reviews. What was saved when there was only one reviewer holds it
// without a list.
export const reviewersOf = <T extends z.ZodType>(one: T) =>
  z
    .union([
      z.array(one).min(1).max(mostReviewers),
      one.transform((only) => [only]),
    ])
    .optional();

// A step that can start several times, each time with another ID.
const repeated = launchRequest.omit({ requestId: true }).extend({ prompt });

// What continues the work of a launch. Its prompts have blanks for what is not known
// yet: the number of the pull request, its commit and the findings.
export const nextSteps = z.strictObject({
  // Present when its bots review in Ducky, before its pull request: the message that asks
  // the author to commit the work.
  local: z
    .strictObject({
      requestId: z.uuid(),
      prompt,
      // Its project had no code service at the start, so the work ends on this Mac.
      stays: z.literal(true).optional(),
    })
    .optional(),
  // The message that asks for the pull request. Absent when the owner asks for it.
  open: z.strictObject({ requestId: z.uuid(), prompt }).optional(),
  // They start together, on the same commit.
  review: reviewersOf(
    launchRequest.extend({
      prompt,
      // Only the approval of the design starts it, because the owner did not choose it.
      withDesign: z.literal(true).optional(),
    }),
  ),
  // Without a bot, it goes to the agent that wrote the code.
  fix: launchRequest.extend({ prompt }).optional(),
  // Only for a task that can start from code that is not merged yet: the messages that bring
  // the merged code into its branch. The author gets one, and first who fixes the conflicts
  // when that is a bot.
  update: z
    .strictObject({ author: repeated, fixer: repeated.optional() })
    .optional(),
  // Checks the finished work. It can send it back to who fixes the findings or CI.
  // Without a bot for that, and for what the owner writes, the author gets it.
  final: z
    .strictObject({
      check: repeated,
      author: repeated,
      findings: repeated.optional(),
      ci: repeated.optional(),
      // The owner merges this one, whatever its project says.
      byYou: z.literal(true).optional(),
    })
    .optional(),
  // It can start several times, each time with the next ID. A restored database can
  // hold fewer of them.
  conflicts: repeated
    .extend({ requestIds: z.array(z.uuid()).max(conflictLimit) })
    .optional(),
});

export type NextSteps = z.infer<typeof nextSteps>;

// A launch with the exact prompts that the owner saw.
export const approvedLaunch = launchRequest.extend({
  prompt,
  workflow: nextSteps.optional(),
  // Present when its task starts with a design: who writes it, before this one. It waits
  // with it, so nothing else has to know that two agents start.
  designer: launchRequest.extend({ prompt }).optional(),
  // Why the task starts without the design that its workflow has.
  undesigned: text.trim().min(1).max(300).optional(),
});

export type ApprovedLaunch = z.infer<typeof approvedLaunch>;

// The bots that review this task in any case, whatever the project says. Beside a launch
// and never in it, because an older release refuses a launch with another field.
export const always = z.array(z.uuid()).max(mostReviewers).optional();

export const assignment = z.object({
  ...launchFields,
  botId: z.uuid().optional(),
  // Records saved before this field existed are of the first tool.
  orchestrator: orchestratorId.default(firstTool()),
  status: z.enum(["pending", "started", "uncertain", "failed"]),
  createdAt: text,
  // When the owner asked for it. `createdAt` moves while a launch waits its turn.
  askedAt: text.optional(),
  previousUpdate: text.optional(),
  agentId: resourceId.optional(),
  workspaceId: resourceId.optional(),
  // The launch whose branch it works on, for a designer: its builder gets the branch.
  branchOf: z.uuid().optional(),
  // Why a reviewer that can share the worktree of its pull request got a new one.
  apart: text.optional(),
  // For a shared worktree: the agents there before the start, and whether a tool
  // has listed the new one since.
  agentsBefore: z.array(resourceId).optional(),
  listed: z.boolean().optional(),
  // The code service showed no conflict after this fix, so a later conflict is a new one.
  done: z.boolean().optional(),
  // Its agent waits inside its turn for an answer or a permission.
  waitsForYou: z.literal(true).optional(),
  // Its agent ended its turn, and nobody asked it more yet.
  rests: z.literal(true).optional(),
  // When the last of these two ended. The owner can write in the tool, which leaves no
  // launch.
  answeredAt: z.iso.datetime().optional(),
  // Set when Ducky started it from a plan, without a click.
  planned: z.boolean().optional(),
  // When the owner planned it, for one that is no step of a plan with several.
  plannedAt: text.optional(),
  // The workflow that started it, without a click.
  workflow: z.uuid().optional(),
  // The commit of the base branch that a workflow found in conflict with `revision`.
  baseRevision: commitId.optional(),
  // For a review of the architecture: the design of its pull request. `unread` when Ducky
  // could not give it to the reviewer.
  approved: z
    .object({ design: z.uuid(), unread: z.literal(true).optional() })
    .optional(),
  // The robot comments that were sent, and how many comments each thread had.
  findings: z
    .array(z.object({ id: z.number(), comments: z.number() }))
    .optional(),
  // For a planned one, a fix of conflicts or a send of findings: whether it was seen at rest since.
  ended: z.boolean().optional(),
  // The end of the turn whose work was seen, so that nothing waits for it any more. An older
  // release drops it.
  shown: z.iso.datetime().optional(),
  // What `server/results.ts` counts later. The account that it started with, a short hash
  // of the instructions of its bot, and since when it waited for a place.
  account: accountId.optional(),
  instructions: text.optional(),
  readyAt: text.optional(),
  // Only for a review that posts: whether its prompt asks for the mark of
  // `shared/marker.ts`. One that was approved before an update does not.
  marked: z.boolean().optional(),
  // Only for a message to the Chief of Staff that is not about a blocked agent.
  asks: z.literal("reviewers").optional(),
  // Whether its agent got the rules about the kind and the proof of a finding.
  kinds: z.literal(true).optional(),
  // The parts that its agent was asked to review, only for an Architect.
  parts: z.array(part).optional(),
  // Its agent opened in a terminal, so nobody can read its answer. An older release drops it.
  terminal: z.literal(true).optional(),
  // Only for a conversation of a project: the hash of what the owner wrote, so that the same
  // words never arrive twice.
  said: text.optional(),
});

export type Assignment = z.infer<typeof assignment>;
