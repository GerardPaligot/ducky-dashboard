import { z } from "zod";
import { accountId } from "./accounts.ts";
import { text } from "./basics.ts";
import { cost } from "./costs.ts";
import { findingKind } from "./finding-kinds.ts";
import { causedItem } from "./merge-days.ts";
import { part } from "./parts.ts";
import { profiles } from "./profiles.ts";
import { taskId } from "./tasks.ts";
import { provider } from "./tools.ts";
import { stepId } from "./workflows.ts";

// What each bot brought, from what Ducky saw. Only numbers, categories, times and IDs. The
// text of a finding is never here. `shared/results.ts` has what follows from it.

const at = z.iso.datetime();

const count = z.number().int().min(0);

// In milliseconds.
const time = z.number().min(0);

const pullNumber = z.int().positive();

// What a finding is worth, the most first.
export const importance = z.enum(["bug", "test", "improvement", "none"]);

export type Importance = z.infer<typeof importance>;

// What became of a finding. `closed` when its thread was resolved without an answer, and
// `unknown` for one in the text of a review, which has no thread.
export const fate = z.enum(["fixed", "refused", "open", "closed", "unknown"]);

export type Fate = z.infer<typeof fate>;

// How a step ended. `unsure` when its tool cannot tell. The last two never started.
export const stepEnd = z.enum([
  "finished",
  "failed",
  "stopped",
  "unsure",
  "skipped",
  "unstarted",
]);

export type StepEnd = z.infer<typeof stepEnd>;

// How long something waited, for what.
export const waits = z.object({ place: time, ci: time, you: time });

export type Waits = z.infer<typeof waits>;

// One launch, or one that a workflow left out.
export const resultStep = z.object({
  // The request ID of its launch.
  id: text,
  projectId: z.uuid(),
  // The workflow that it belongs to, and its step there. An answer to a blocked agent is
  // no step.
  runId: z.uuid().optional(),
  step: stepId.optional(),
  taskId: taskId.optional(),
  pull: pullNumber.optional(),
  // Absent for an agent that no bot started.
  botId: z.uuid().optional(),
  use: z.enum(profiles.map((p) => p.id)),
  account: accountId.optional(),
  provider: provider.optional(),
  model: text.optional(),
  reasoning: text.optional(),
  // Changes with the instructions of the bot, and says nothing about them.
  instructions: text.optional(),
  readyAt: at.optional(),
  startedAt: at.optional(),
  // Absent while it works, and when nobody can tell.
  endedAt: at.optional(),
  end: stepEnd.optional(),
  // Why it did not start.
  reason: text.optional(),
  // The Chief of Staff left it out at least once, also when it started later.
  leftOut: z.literal(true).optional(),
  // Between `readyAt` and `startedAt`.
  waited: waits,
  // How long its questions waited for the owner. It did not work meanwhile.
  asked: time,
  // Only for a review. `known` when Ducky read the code service after its end, and
  // nothing there lacks the name of its bot. `private` when it posts nothing.
  findings: z.enum(["known", "unsure", "private"]).optional(),
  // Absent for one that did not start. Without an amount and tokens, it is unknown.
  cost: z.object({ known: cost.optional() }).optional(),
});

export type ResultStep = z.infer<typeof resultStep>;

export const resultFinding = z.object({
  // The first comment of its thread, or a place in the text of a review.
  id: text,
  pull: pullNumber,
  // Its address on the code service.
  url: text,
  // The launch that wrote it. Absent when Ducky does not know.
  stepId: text.optional(),
  at,
  fate,
  // The commit that fixes it, and how many lines that commit changes.
  commit: text.optional(),
  lines: count.optional(),
  // Absent while nobody judged it.
  importance: importance.optional(),
  // Findings with the same one are about the same problem. Absent like the importance.
  problem: text.optional(),
  // The owner chose the importance or the group.
  byYou: z.literal(true).optional(),
  // What its bot said that it is. Absent for one from before the kinds.
  kind: findingKind.optional(),
  // The part of a review of the Architect, the same.
  part: part.optional(),
  // An improvement that nobody was asked to correct.
  unasked: z.literal(true).optional(),
});

export type ResultFinding = z.infer<typeof resultFinding>;

// The type at the start of its title, such as "fix". `other` without one.
export const changeType = z.enum([
  ...["feat", "fix", "perf", "refactor", "test", "docs", "style"],
  ...["build", "ci", "chore", "revert", "other"],
] as const);

export type ChangeType = z.infer<typeof changeType>;

export const resultPull = z.object({
  number: pullNumber,
  url: text,
  state: z.enum(["open", "merged", "closed"]),
  mergedAt: at.optional(),
  type: changeType.optional(),
  // Added and removed together. Absent until Ducky read them.
  lines: count.optional(),
  files: count.optional(),
  // How many of its commits failed in CI.
  failures: count,
  // Agents also worked on it before the first record, so its steps are not all here. Only
  // for a whole project.
  older: z.literal(true).optional(),
});

export type ResultPull = z.infer<typeof resultPull>;

// One task, or one repair of the default branch, from the start of its workflow.
export const resultWork = z.object({
  // Its workflow.
  id: z.uuid(),
  projectId: z.uuid(),
  taskId: taskId.optional(),
  pull: pullNumber.optional(),
  startedAt: at,
  // How often the final check sent it back, and how often Ducky started a fix of conflicts.
  sentBack: count,
  conflicts: count,
  // What the owner did: the questions that they got and the changes that they asked for.
  questions: count,
  changes: count,
  // Until the merge, or until now. `you` also has the time of the questions.
  waited: waits,
  // How long the questions alone waited.
  asked: time,
});

export type ResultWork = z.infer<typeof resultWork>;

// One final check. An agent can do several of them.
export const resultCheck = z.object({
  // The request ID of its launch or message.
  id: text,
  projectId: z.uuid(),
  // Its workflow.
  runId: z.uuid(),
  botId: z.uuid().optional(),
  at,
  // Absent until its agent answered, and when it gave no answer.
  // "review" when it asked for a proof.
  answer: z.enum(["merge", "back", "ask", "review"]).optional(),
  // It was decided without the owner, as the history of the setting counts it.
  alone: z.literal(true).optional(),
  // An agent got the work back, from the check or from the owner.
  sent: z.literal(true).optional(),
  // Who merged this commit.
  merged: z.enum(["ducky", "you"]).optional(),
});

export type ResultCheck = z.infer<typeof resultCheck>;

export const resultCause = z.object({
  // Where the owner said it.
  projectId: z.uuid(),
  item: causedItem,
  // The pull request that caused it.
  cause: pullNumber,
  at,
});

export type ResultCause = z.infer<typeof resultCause>;

// The same in a project without a code service: which finished work caused it.
export const workCause = z.object({
  projectId: z.uuid(),
  item: z.strictObject({ taskId }),
  cause: taskId,
  at,
});

export type WorkCause = z.infer<typeof workCause>;

export const results = z.object({
  // Only the final checks can be from before this moment.
  since: at,
  // Its name, such as `owner/name`.
  repository: text,
  steps: z.array(resultStep),
  findings: z.array(resultFinding),
  pulls: z.array(resultPull),
  works: z.array(resultWork),
  // Only for a whole project.
  checks: z.array(resultCheck),
  causes: z.array(resultCause),
  workCauses: z.array(workCause),
});

export type Results = z.infer<typeof results>;

export const resultsRequest = z.discriminatedUnion("type", [
  // Corrects the importance of a finding, and of the others about the same problem.
  z.strictObject({
    type: z.literal("judge"),
    ...{ projectId: z.uuid(), pull: pullNumber, id: text.max(64) },
    importance,
  }),
  // Says that a finding is about the same problem as `with`, or about one of its own.
  z.strictObject({
    type: z.literal("group"),
    ...{ projectId: z.uuid(), pull: pullNumber, id: text.max(64) },
    with: text.max(64).optional(),
  }),
  // Says which pull request caused a problem. Without `cause`, none did.
  z.strictObject({
    type: z.literal("cause"),
    projectId: z.uuid(),
    item: causedItem,
    cause: pullNumber.optional(),
  }),
  // The same without a code service, with the task of a finished work.
  z.strictObject({
    type: z.literal("cause-work"),
    projectId: z.uuid(),
    item: z.strictObject({ taskId }),
    cause: taskId.optional(),
  }),
]);

export type ResultsRequest = z.infer<typeof resultsRequest>;

// The pull requests that last changed the lines that this one changes, the most lines
// first.
export const suspects = z.object({
  pulls: z.array(z.object({ number: pullNumber, lines: count })),
});

export type Suspects = z.infer<typeof suspects>;

// How the agent of a final check says what the findings are worth. Each row is one problem,
// with the IDs of all the findings about it.
export const judged = z
  .array(
    z.strictObject({
      ids: z
        .array(
          z.union([text.min(1).max(64), z.int().positive().transform(String)]),
        )
        .min(1),
      value: importance,
    }),
  )
  .max(1000);

export type Judged = z.infer<typeof judged>;
