import { z } from "zod";
import { computerId } from "../places.ts";
import { approvedChief } from "./talks.ts";
import { commitId, resourceId, text } from "./basics.ts";
import { answererChoice, answering, block, questionLimit } from "./blocks.ts";
import {
  approving,
  check,
  checkHistory,
  guarded,
  merging,
  words,
} from "./checks.ts";
import { early } from "./early.ts";
import { corrects } from "./finding-kinds.ts";
import { nextSteps, reviewersOf } from "./launch.ts";
import { queue } from "./limits.ts";
import { findingId, localWork, reviewPlace, shownLocal } from "./local.ts";
import { profiles } from "./profiles.ts";
import { shownReport } from "./reports.ts";
import { proofCounts } from "./proofs.ts";
import { chooser, reviewerChoice } from "./reviewer-choice.ts";
import { reviewRule, rule } from "./rules.ts";
import { taskId } from "./tasks.ts";

// What starts a bot once there is code.
const laterId = z.enum(["review", "fix", "final", "conflicts"]);

export type LaterId = z.infer<typeof laterId>;

// Every one of them. Each is a line of `triggers` in `shared/workflows-bots.ts`. The design
// comes before the code, so it is a record of its own and no step of a run.
export type TriggerId = "design" | LaterId;

// The agent that wrote the code, instead of a bot.
export const author = "author";

const worker = z.union([z.literal(author), z.uuid()]);

export type Worker = z.infer<typeof worker>;

// What continues the work in a project. Like its bots, it belongs to the checkout.
export const workflow = z.strictObject({
  sourceId: resourceId,
  on: z.boolean(),
  // Ducky asks for the pull request without a click.
  openPR: z.boolean(),
  // The Architect that each task starts with.
  design: z.uuid().optional(),
  // An absent one starts nothing.
  review: reviewersOf(z.uuid()).refine(
    (ids = []) => new Set(ids).size === ids.length,
  ),
  // What a reviewer does, by the ID of its bot. Only when that is not the first review of its
  // kind, so a workflow without this choice stays as it was.
  uses: z.record(z.uuid(), z.enum(profiles.map((p) => p.id))).optional(),
  fix: worker.optional(),
  // The teammate that checks the finished work.
  final: z.uuid().optional(),
  // The bot that gets a failed CI back from it. Without one, whoever wrote the code does.
  ci: z.uuid().optional(),
  conflicts: worker.optional(),
});

export type Workflow = z.infer<typeof workflow>;

// Only the checkouts that chose "On top of the task before". A table of its own, so that My
// team does not copy it.
export const stacking = z.object({ sourceId: resourceId });

// Only the checkouts where the form does not suggest to refine a big task first.
export const refining = z.object({ sourceId: resourceId });

// `commit` is only for a task that is reviewed in Ducky before its pull request, and `update`
// only for one that started from code that was not merged yet.
export const stepId = z.enum([
  ...["code", "commit", "update", "open"],
  ...laterId.options,
] as const);

export type StepId = z.infer<typeof stepId>;

// What the steps ended with, up to the review and the fix of its findings.
const result = z.object({
  // How many findings stay open. Absent when no review was posted.
  open: z.number().optional(),
  // Somebody was asked to fix them.
  fixed: z.literal(true).optional(),
  // Ducky solved conflicts since.
  solved: z.literal(true).optional(),
  note: text.optional(),
  // The improvements in the text of a review that nobody was asked to correct, and what was
  // corrected. Only on the code service: in Ducky, the findings say it.
  toRead: z.array(findingId).optional(),
  fixedKinds: z
    .object({ bug: z.number(), test: z.number(), improvement: z.number() })
    .optional(),
});

export type Result = z.infer<typeof result>;

export const runState = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("waiting"),
    // The step that it is at, or that starts next.
    step: stepId,
    note: text.optional(),
    // Present once the step could start, but for a place.
    queue: queue.optional(),
    // Nothing continues without the owner.
    you: z.literal(true).optional(),
    // It waits for the CI of its pull request.
    ci: z.literal(true).optional(),
    // What Ducky found does not fit the link of its project, so nothing starts. It is
    // "missing" once that lasts, and then the owner has to look.
    project: z.enum(["checking", "missing"]).optional(),
    // The last commit of an open pull request that misses a reviewed one. The owner can
    // say that it is right.
    head: commitId.optional(),
    // Its computer does not answer, so none of its limits counts.
    away: computerId.optional(),
  }),
  z.object({
    kind: z.literal("ready"),
    at: z.iso.datetime(),
    ...result.shape,
  }),
  z.object({
    kind: z.literal("stopped"),
    step: stepId,
    reason: text,
    // What its agents did until then needs nobody once it is dismissed.
    at: z.iso.datetime().optional(),
    // Its pull request was closed, so there is nothing to resume.
    closed: z.literal(true).optional(),
  }),
]);

export type RunState = z.infer<typeof runState>;

// How the agent of a reviewer ended. `unsure` when its tool cannot tell.
const reviewEnd = z.enum(["done", "failed", "unsure"]);

const reviewed = z.object({
  end: reviewEnd,
  // Until then, its workflow speaks for it. Absent when it ended after the owner took
  // the workflow away.
  at: z.iso.datetime().optional(),
});

export type Reviewed = z.infer<typeof reviewed>;

// `waiting` until it starts. `skipped` when its rule says that the change does not need it.
const reviewState = z.enum([
  "waiting",
  "working",
  "skipped",
  ...reviewEnd.options,
]);

export type ReviewState = z.infer<typeof reviewState>;

// The workflow of one task, of one repair of the default branch, or of the rules that the
// owner accepted, from the start of its implementer.
export const run = z.object({
  // The request ID of the launch of its implementer.
  id: z.uuid(),
  projectId: z.uuid(),
  // Absent for a repair and for the rules of the project.
  taskId: taskId.optional(),
  // The broken commit of the default branch that it repairs.
  repair: commitId.optional(),
  // The proposals whose accepted rules it writes.
  lessons: z.uuid().optional(),
  // Then `lessons` is the ID of an accepted cleanup.
  cleanup: z.literal(true).optional(),
  title: text,
  // The bot that writes the code.
  botId: z.uuid().optional(),
  createdAt: z.iso.datetime(),
  // The steps as the owner approved them.
  next: nextSteps,
  // Why it started without the design that its workflow has.
  undesigned: text.optional(),
  // Ducky starts its conversation with the Chief of Staff soon after its first agent. Absent
  // for one from before the conversations, which gets one when it needs it.
  talks: z.literal(true).optional(),
  pull: z.object({ number: z.number(), url: text }).optional(),
  state: runState,
  // Present once every step ended. Only conflicts can keep it from being ready then.
  result: result.optional(),
  // The final checks, the latest last.
  checks: z.array(check).optional(),
  // The times when its agent ended its turn and the Chief of Staff looked, the latest last.
  blocks: z.array(block).optional(),
  // Only for a task that is reviewed in Ducky.
  local: localWork.optional(),
  // Only for a task that started from code that was not merged yet.
  early: early.optional(),
  // The last commit of its pull request, and when Ducky first saw it. The code service
  // needs some time to start its CI.
  seenHead: z.object({ commit: text, at: z.iso.datetime() }).optional(),
  // Until when a step waited for an account that is almost used. That time does not count
  // as a wait that lasts too long.
  heldUntil: z.iso.datetime().optional(),
  // When the owner last chose Resume. Each limit of time starts again then.
  continuedAt: z.iso.datetime().optional(),
  // What it waits for after its first steps, and since when. Absent while the owner has to
  // act, during a pause of the owner, and while CI runs, which has a limit of its own.
  waits: z
    .object({
      for: z.enum(["agent", "place", "service"]),
      since: z.iso.datetime(),
    })
    .optional(),
  // How many fixes of conflicts are over. A launch after them still goes on.
  settled: z.number().optional(),
  // The steps whose agent ended well. It can be archived since.
  done: z.array(stepId).optional(),
  // The reviewers that ended, by the request ID of their launch.
  reviews: z.record(z.uuid(), reviewed).optional(),
  // When a reviewer is needed, as the project said at the start of the task. By request
  // ID, like the next two. An older release drops them, and then starts every reviewer.
  rules: z.record(z.uuid(), rule).optional(),
  // As the project said at the start or the approval of the task. Absent means all.
  corrects: corrects.optional(),
  // The same for who chooses its reviewers.
  chooses: chooser.optional(),
  // The reviewers that the Chief of Staff can never leave out, by request ID.
  kept: z.array(z.uuid()).optional(),
  // What Ducky asked it about the reviewers, the latest last. Only the history: `skipped`
  // says who does not start.
  choices: z.array(reviewerChoice).optional(),
  // Each time that the owner sent improvements to the author, on the code service. The last
  // one goes on until it is done.
  improved: z
    .array(
      z.object({
        requestId: z.uuid(),
        at: z.iso.datetime(),
        // Empty once Ducky gave them back to the owner, because nobody could correct them.
        findings: z.array(findingId),
        // The owner resumed the workflow after it stopped here.
        resumed: z.literal(true).optional(),
        done: z.literal(true).optional(),
      }),
    )
    .optional(),
  // Why a reviewer does not start on this commit, because of a rule or of the Chief of
  // Staff. Without a reason, it is only the proof that Ducky looked.
  skipped: z
    .object({
      commit: text,
      reasons: z.record(z.uuid(), text),
      // The ones that the owner started anyway during the reviews.
      anyway: z.array(z.uuid()).optional(),
    })
    .optional(),
  // The ones that the owner started after the others ended, until they ended too.
  late: z.array(z.uuid()).optional(),
  // It needs nobody any more, and starts nothing.
  dismissed: z.literal(true).optional(),
  // When it first stopped, once the owner resumed it. A step that the owner started
  // since is not started again.
  resumed: z.iso.datetime().optional(),
  // The owner took it out of what needs them, and Ducky still watches for conflicts.
  seen: z.literal(true).optional(),
  // The owner asked in the conversation of the task to start its stopped agent again.
  again: z.literal(true).optional(),
  // The steps that Ducky may have asked for after the copy that it was restored from.
  // They start only once the owner resumed it.
  unsure: z.array(stepId).optional(),
  // Ducky was restored from a copy since it started. Until the owner looked at it, the
  // Chief of Staff answers none of its agents.
  restored: z.literal(true).optional(),
});

export type Run = z.infer<typeof run>;

// What the page shows of it, without the prompts.
export const shownRun = run
  .omit({
    ...{ next: true, done: true, reviews: true },
    ...{ resumed: true, seenHead: true, settled: true, heldUntil: true },
    ...{ rules: true, skipped: true, late: true, restored: true },
    ...{ again: true, early: true },
    // Page data has no list of files.
    ...{ chooses: true, kept: true, choices: true },
  })
  .extend({
    // Present when its bots review in Ducky, and its pull request opens after that.
    local: shownLocal.optional(),
    // The name of its computer, when it is not this Mac.
    on: text.optional(),
    // Present when it started from code that was not merged yet: the messages that bring the
    // merged code into its branch, and whether it has it.
    updates: z
      .object({ ids: z.array(z.uuid()), done: z.literal(true).optional() })
      .optional(),
    // The pull request to merge before its own, which is on top of that one.
    stack: z
      .object({
        ...{ number: z.number(), url: text },
        behind: z.literal(true).optional(),
        merged: z.literal(true).optional(),
        // Why the code service does not show them as one stack.
        unlinked: text.optional(),
        approvalLost: z.literal(true).optional(),
      })
      .optional(),
    // Who fixes its conflicts, and the launches that did or do it. Absent when nobody
    // does.
    conflicts: z
      .object({ by: worker, requestIds: z.array(z.uuid()) })
      .optional(),
    // Set while the Chief of Staff chooses the reviewers, or when it did not the last time.
    choosing: z.object({ failed: text.optional() }).optional(),
    // Absent without a final check.
    chief: approvedChief.optional(),
    // The owner merges this one, whatever its project says.
    byYou: z.literal(true).optional(),
    // What each bot that ended says that it checked, in the order of the work.
    reports: z.array(shownReport).optional(),
    // How many success criteria are proven. Absent without a list.
    proof: proofCounts.optional(),
    // The other bots that it can still need, each one once.
    bots: z.array(z.uuid()).optional(),
    steps: z.array(
      z.object({
        id: stepId,
        // Absent when no bot started the implementer.
        by: z.union([z.literal("you"), worker]).optional(),
        // What it does. Absent for the first step, whose launch says it, and for the
        // pull request.
        use: z.enum(profiles.map((p) => p.id)).optional(),
        // The launch of the step, or its message to the author.
        requestId: z.uuid().optional(),
        // Only for a reviewer. Each one is a step.
        review: reviewState.optional(),
        // Why this reviewer is skipped.
        reason: text.optional(),
        // The Chief of Staff left it out, and not a rule.
        left: z.literal("lead").optional(),
        // Only for a fix that started before a reviewer.
        earlier: z.enum(["now", "done"]).optional(),
        endedAt: z.iso.datetime().optional(),
      }),
    ),
  });

export type ShownRun = z.infer<typeof shownRun>;

// The workflows as the overview shows them.
export const shownWorkflows = z.object({
  saved: z.array(workflow),
  // The latest one of each task, the latest repair of each project, and the others that
  // need the owner.
  runs: z.array(shownRun),
  // Only the reviewers that do not always review.
  rules: z.array(reviewRule).optional(),
  // Only the checkouts where the owner changed it.
  merging: z.array(merging).optional(),
  // The choices of who answers a blocked agent. See `answering` in `blocks.ts`.
  answering: z.array(answering).optional(),
  // The same for who approves the designs.
  approving: z.array(approving).optional(),
  // The same for where the bots review.
  places: z.array(reviewPlace).optional(),
  // The same for the pull request of an early task.
  stacking: z.array(stacking).optional(),
  // Only where the owner turned the suggestion off.
  refining: z.array(refining).optional(),
  // Only the checkouts with an answer.
  history: z.array(checkHistory).optional(),
});

// The work whose folder the owner wants to see.
export const folderRequest = z.strictObject({ id: z.uuid() });

export const workflowRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("save"), workflow }),
  // Ends the workflow of a task, also one that is ready. Its agent goes on.
  z.strictObject({ type: z.literal("stop"), id: z.uuid() }),
  // The owner has the work of a task that stays on this Mac, or does not want it.
  z.strictObject({ type: z.literal("done"), id: z.uuid() }),
  // Takes a finished or stopped one out of what needs the owner.
  z.strictObject({ type: z.literal("dismiss"), id: z.uuid() }),
  // Continues a stopped one from its step. `at` is the stop that the page showed.
  z.strictObject({
    type: z.literal("resume"),
    id: z.uuid(),
    at: z.iso.datetime().optional(),
  }),
  // Who merges in a project, and what Ducky never merges there. Each is a request of its
  // own, so that two devices do not undo each other.
  z.strictObject({
    type: z.literal("merging"),
    ...merging.pick({ sourceId: true, by: true }).shape,
    // Who answers a blocked agent, when the same click also decides that.
    answering: answering.shape.by.optional(),
  }),
  // Who answers an agent that is blocked in a task, in a project or in a team.
  z.strictObject({
    type: z.literal("answering"),
    ...{ sourceId: resourceId, by: answererChoice },
    // The checkouts where the page said that the Chief of Staff then answers, for a team.
    // Another one keeps the server from saving it.
    named: z.array(resourceId).optional(),
  }),
  // Who approves the design of a task.
  z.strictObject({ type: z.literal("approving"), ...approving.shape }),
  // When the pull request of an early task opens. A task keeps the choice it started with.
  z.strictObject({
    type: z.literal("stacking"),
    ...{ sourceId: resourceId, on: z.boolean() },
  }),
  // Whether the form suggests to refine a big task first.
  z.strictObject({
    type: z.literal("refining"),
    ...{ sourceId: resourceId, on: z.boolean() },
  }),
  z.strictObject({ type: z.literal("guard"), sourceId: resourceId, guarded }),
  // Where the bots review. It changes nothing for a task that started.
  z.strictObject({ type: z.literal("place"), ...reviewPlace.shape }),
  // When a reviewer reviews. Without `rule`, always.
  z.strictObject({
    type: z.literal("rule"),
    ...{ sourceId: resourceId, botId: z.uuid() },
    rule: rule.optional(),
  }),
  // Starts a reviewer that was skipped, by the request ID of its step.
  z.strictObject({
    type: z.literal("review"),
    ...{ id: z.uuid(), requestId: z.uuid() },
  }),
  // Sends the words of the owner to the author, or asks for another final check, with or
  // without words for it. `check` is the one that the page showed.
  z.strictObject({
    type: z.literal("reply"),
    ...{ id: z.uuid(), check: z.uuid(), text: words },
  }),
  // Sends the words of the owner to a blocked agent: one text, or one for each answer of the
  // Chief of Staff. `id` is the work of the task, also while its design is written. `block` is
  // the moment that the page showed.
  z.strictObject({
    type: z.literal("answer"),
    ...{ id: z.uuid(), block: z.uuid() },
    answers: z.array(words).min(1).max(questionLimit),
  }),
  // A blocked agent that got the work back from the final check has nothing left to do, so a
  // new final check starts. The agent gets nothing.
  z.strictObject({
    type: z.literal("nothingLeft"),
    ...{ id: z.uuid(), block: z.uuid() },
    // For who checks. Only the conversation of the task sends it.
    text: words.optional(),
  }),
  // The owner tried what only they can check, or does not need it.
  z.strictObject({
    type: z.literal("tried"),
    ...{ id: z.uuid(), check: z.uuid() },
  }),
  z.strictObject({
    type: z.literal("recheck"),
    ...{ id: z.uuid(), check: z.uuid(), text: words.optional() },
  }),
  // Sends the findings without an answer again. `send` is the last message that the page
  // showed.
  z.strictObject({
    type: z.literal("resend"),
    ...{ id: z.uuid(), send: z.uuid() },
  }),
  // Sends improvements that nobody was asked to correct to the author.
  z.strictObject({
    ...{ type: z.literal("improve"), id: z.uuid() },
    findings: z
      .array(findingId)
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
  // Opens the pull request without the missing answers. Without `send`, nobody was asked for
  // one. With `head`, goes on with that last commit of the pull request instead.
  z.strictObject({
    type: z.literal("anyway"),
    ...{ id: z.uuid(), send: z.uuid().optional() },
    head: commitId.optional(),
  }),
  // The owner replaced the secret that a finding is about.
  z.strictObject({
    type: z.literal("replaced"),
    ...{ id: z.uuid(), finding: findingId },
  }),
]);

export type WorkflowRequest = z.infer<typeof workflowRequest>;

// Whether pull requests of a project can open on top of each other, or why not.
export const canStack = z.union([
  z.object({ can: z.literal(true) }),
  // `failed` when the check itself failed, so another try can help.
  z.object({
    ...{ can: z.literal(false), why: text },
    failed: z.literal(true).optional(),
  }),
]);

export type CanStack = z.infer<typeof canStack>;

// The default branch, where new work starts in a project.
export const projectStart = z.object({ base: text });

export type ProjectStart = z.infer<typeof projectStart>;
