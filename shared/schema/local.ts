import { z } from "zod";
import { commitId, oneLineOf, resourceId, text, visible } from "./basics.ts";
import { findingKind } from "./finding-kinds.ts";
import { part } from "./parts.ts";
import { checkProof, proof } from "./proofs.ts";
import { localReport, sentReport } from "./reports.ts";

// The review of a task in Ducky, before its pull request. Its findings stay on this Mac.

// "github" is from before the services and is stored. It means the pull request, in whatever
// service has it.
export const onPull = "github";

const reviewPlaces = [onPull, "ducky"] as const;

// Where the bots review in a checkout. Not a part of its workflow, because an older
// release refuses one with another field.
export const reviewPlace = z.object({
  sourceId: resourceId,
  in: z.enum(reviewPlaces),
  // Whether the pull request says what a review in Ducky found.
  summary: z.boolean(),
  // Which findings the author gets by itself. Absent for all of them.
  corrects: z.literal("bugs").optional(),
  // Who chooses the reviewers of a task. Absent for all of them.
  chooses: z.literal("lead").optional(),
});

export type ReviewPlace = z.infer<typeof reviewPlace>;

const at = z.iso.datetime();

// How many findings one review can have.
export const mostFound = 50;

// Two sentences.
export const findingLimit = 500;

// The launch of the reviewer and the place in its list, so that the same review can never
// give a second finding.
export const findingId = text.regex(
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.\d{1,2}$/,
);

const oneLine = oneLineOf(findingLimit);

export const findingType = z.enum([
  ...["fix", "feat", "perf", "refactor", "test", "docs"],
  ...["style", "build", "ci"],
] as const);

// Inside the repository, so not from a drive either.
const file = text
  .min(1)
  .max(1024)
  .regex(
    RegExp(
      String.raw`^(?![/~\\]|[A-Za-z]:[\\/])(?!.*(^|/)\.\.?(/|$))${visible}+$`,
      "u",
    ),
    "Give the path of a file, from the root of the repository.",
  );

const found = {
  file,
  line: z.int().positive().max(10_000_000).optional(),
  type: findingType,
  text: oneLine,
};

// What the agent of a reviewer sends to Ducky, once. Without a finding, the list is empty.
export const sentReview = z.strictObject({
  findings: z
    .array(
      z.strictObject({
        ...{ ...found, secret: z.boolean().optional() },
        // Only an older prompt does not ask for the kind.
        ...{ kind: findingKind.optional(), proof: proof.optional() },
        // Only a prompt that names its parts asks for it.
        part: part.optional(),
      }),
    )
    .max(mostFound),
  // What it could not check, such as a product that does not start.
  // The prompts from before the reports ask for it.
  note: oneLine.optional(),
  report: sentReport.optional(),
});

export type SentReview = z.infer<typeof sentReview>;

// What who fixes the findings sends to Ducky, once for each message that it got.
export const sentFixes = z.strictObject({
  answers: z
    .array(
      z.discriminatedUnion("answer", [
        z.strictObject({
          ...{ id: findingId, answer: z.literal("fixed"), commit: commitId },
          secret: z.boolean().optional(),
        }),
        z.strictObject({
          ...{ id: findingId, answer: z.literal("refused"), reason: oneLine },
          secret: z.boolean().optional(),
        }),
      ]),
    )
    .min(1)
    .max(1000),
  report: sentReport.optional(),
});

export type SentFixes = z.infer<typeof sentFixes>;

export const localFinding = z.object({
  id: findingId,
  runId: z.uuid(),
  // The launch of its reviewer, and its bot.
  reviewer: z.uuid(),
  botId: z.uuid().optional(),
  at,
  // The commit that was reviewed.
  commit: commitId,
  type: findingType,
  // These, and the reason below, are removed some time after the end of the task.
  file: text.optional(),
  line: z.number().optional(),
  text: text.optional(),
  proof: proof.optional(),
  // Absent for one from before the kinds, which is corrected as a bug.
  kind: findingKind.optional(),
  // Only the Architect has parts, and none before they came.
  part: part.optional(),
  // Its project corrects only the bugs and the missing tests. Nobody gets this one before
  // the owner asks for it.
  toRead: z.literal(true).optional(),
  askedAt: at.optional(),
  // A secret is in a commit. It stays open until the owner replaced it.
  secret: z.literal(true).optional(),
  replacedAt: at.optional(),
  answer: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("fixed"), at, commit: commitId }),
      z.object({ kind: z.literal("refused"), at, reason: text.optional() }),
    ])
    .optional(),
});

export type LocalFinding = z.infer<typeof localFinding>;

// One review that Ducky got, also without a finding.
export const localReview = z.object({
  // The launch of its reviewer.
  id: z.uuid(),
  runId: z.uuid(),
  botId: z.uuid().optional(),
  at,
  commit: commitId,
  note: text.optional(),
});

export type LocalReview = z.infer<typeof localReview>;

// What the page reads about one task.
export const taskReview = z.object({
  reviews: z.array(localReview),
  // The oldest first.
  findings: z.array(localFinding),
  reports: z.array(localReport),
  // The last list of a final check.
  proof: checkProof.optional(),
});

export type TaskReview = z.infer<typeof taskReview>;

export const shownFiles = 50;

// What the last agent left on this Mac, for a project without a code service.
export const finishedWork = z.object({
  ...{ branch: text, commit: commitId },
  // Its folder, while it exists.
  path: text.optional(),
  // The first ones, and how many there are.
  files: z.array(text).max(shownFiles),
  count: z.int().min(0),
});

export type FinishedWork = z.infer<typeof finishedWork>;

// What a workflow keeps about its review in Ducky.
export const localWork = z.object({
  // The commit that its reviewers read. Absent until the author committed the work.
  commit: commitId.optional(),
  // Where the work starts, and the default branch then.
  start: commitId.optional(),
  base: text.optional(),
  // The messages to who fixes the findings, the latest last. Each one is here before it
  // is sent, and its launch record is the proof that it was.
  sends: z
    .array(
      z.object({
        requestId: z.uuid(),
        at,
        commit: commitId,
        findings: z.array(findingId),
        // Why it could not start. The owner sends it again, or goes on without it.
        failed: text.optional(),
      }),
    )
    .optional(),
  // The owner opens the pull request without the missing answers, up to this moment.
  anyway: at.optional(),
  // The last commit of a pull request that the owner accepts without the reviewed ones,
  // as after a rebase. Another one asks again.
  accepted: commitId.optional(),
  // Only for a task that stays on this Mac: what is finished, and who ended it since. The
  // owner said it, or the default branch has the work.
  end: finishedWork.optional(),
  done: z.object({ at, by: z.enum(["you", "branch"]) }).optional(),
});

export type LocalWork = z.infer<typeof localWork>;

const count = z.int().min(0);

export const findingCounts = z.object({
  found: count,
  fixed: count,
  refused: count,
  // Without an answer. One that nobody asked for is only to read.
  open: count,
  toRead: count.default(0),
  // Of the fixed ones that have a kind.
  fixedBugs: count.default(0),
  fixedTests: count.default(0),
  fixedImprovements: count.default(0),
  // How many are about a secret that the owner did not replace yet.
  secrets: count,
});

export type FindingCounts = z.infer<typeof findingCounts>;

// The same for the page, without a text.
export const shownLocal = z.object({
  ...findingCounts.shape,
  commit: commitId.optional(),
  sends: z.array(z.uuid()),
  // In the last message, without an answer. Only during the review and the corrections.
  correcting: count.default(0),
  // Without an answer, and in no message yet. Only once there was a message.
  queued: count.default(0),
  // Who fixes the findings ended without an answer to all of them, so the owner sends
  // them again or opens the pull request anyway.
  unanswered: z.literal(true).optional(),
  // The owner chose to open the pull request anyway.
  anyway: z.literal(true).optional(),
  // It has no pull request, and ends on this Mac.
  stays: z.literal(true).optional(),
  ...localWork.pick({ end: true, done: true }).shape,
});

export type ShownLocal = z.infer<typeof shownLocal>;
