import { z } from "zod";
import { commitId, resourceId, text } from "./basics.ts";
import { botSettings } from "./bots.ts";
import { cost } from "./costs.ts";
import { findingKind } from "./finding-kinds.ts";
import { instructionLimit, instructions } from "./launch.ts";
import { queue } from "./limits.ts";
import { findingType } from "./local.ts";
import { profiles } from "./profiles.ts";
import { proof } from "./proofs.ts";

// A test of a reviewer on the known bugs of its project. Its reviews are never results of
// that project.

const at = z.iso.datetime();

const pullNumber = z.int().positive();

// How many pull requests one test reads at most.
export const mostCases = 10;

// How many known bugs a project needs before a test says anything.
export const fewestBugs = 10;

// What a bot was, or would be.
export const version = z.strictObject({
  settings: botSettings,
  instructions: instructions.max(instructionLimit.project),
});

export type Version = z.infer<typeof version>;

export const bugText = z.object({
  file: text.optional(),
  line: z.number().optional(),
  type: text.optional(),
  text,
});

export type BugText = z.infer<typeof bugText>;

export const testBug = z.object({
  // Stable inside its test, such as "B1".
  id: text,
  // The findings about it. One that the owner marked in a test is `<test>.<label>`.
  findings: z.array(text).min(1),
  // The line comment that has its text on the code service.
  comment: z.int().positive().optional(),
  // Its text, when Ducky still had it.
  text: bugText.optional(),
  // Its text was removed, some time after the end of the test.
  textRemoved: z.literal(true).optional(),
});

export type TestBug = z.infer<typeof testBug>;

// Random, so that it says nothing about who wrote the finding.
export const findingLabel = text.regex(/^f-[a-f0-9]{8}$/);

export const testFinding = z.object({
  label: findingLabel,
  type: findingType,
  // These are removed some time after the end of the test.
  file: text.optional(),
  line: z.number().optional(),
  text: text.optional(),
  proof: proof.optional(),
  kind: findingKind.optional(),
  secret: z.literal(true).optional(),
  // The owner says that it is a real bug.
  marked: z.literal(true).optional(),
});

export type TestFinding = z.infer<typeof testFinding>;

export const testJob = z.object({
  // The request ID of its launch. It is there from the start of the test, so that a
  // restart never starts the same work twice.
  id: z.uuid(),
  state: z.enum(["waiting", "working", "sent", "failed"]),
  startedAt: at.optional(),
  endedAt: at.optional(),
  // Why it failed.
  reason: text.optional(),
  // Of the answer, to know the same one again.
  digest: text.optional(),
  // What became of its worktree.
  worktree: z
    .union([z.literal("removed"), z.object({ kept: text })])
    .optional(),
});

export type TestJob = z.infer<typeof testJob>;

export const testReview = testJob.extend({
  found: z.array(testFinding).optional(),
});

export type TestReview = z.infer<typeof testReview>;

// The findings about one problem, and the known bug that it is.
export const testRow = z.object({
  labels: z.array(findingLabel).min(1),
  bug: text.optional(),
});

export type TestRow = z.infer<typeof testRow>;

export const testCase = z.object({
  pull: pullNumber,
  commit: commitId,
  // Where its change starts.
  start: commitId,
  // The workflow that had this commit, for the design of its task.
  runId: z.uuid().optional(),
  bugs: z.array(testBug),
  // In the order of the versions.
  reviews: z.array(testReview),
  comparison: testJob,
  // Absent until its findings are compared.
  rows: z.array(testRow).optional(),
  // The bugs whose comment nobody can read any more.
  unread: z.array(text).optional(),
  // Why it does not count, for any version.
  leftOut: text.optional(),
});

export type TestCase = z.infer<typeof testCase>;

export const bugTestState = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("running"),
    // What the next start waits for.
    note: text.optional(),
    queue: queue.optional(),
  }),
  z.object({ kind: z.literal("done"), at }),
  z.object({ kind: z.literal("stopped"), at, reason: text }),
]);

export const bugTest = z.object({
  // The request of the page that asked for it.
  id: z.uuid(),
  projectId: z.uuid(),
  botId: z.uuid(),
  // What the bot was asked to do.
  use: z.enum(profiles.map((p) => p.id)),
  createdAt: at,
  // The first one is the bot as it was. The second one is the change.
  versions: z.array(version).min(1).max(2),
  cases: z.array(testCase).min(1).max(mostCases),
  state: bugTestState,
  // The owner does not want the change.
  dropped: z.literal(true).optional(),
});

export type BugTest = z.infer<typeof bugTest>;

// What the page reads.

const count = z.int().min(0);

export const knownBug = z.object({
  pull: pullNumber,
  // Its first finding, on the code service.
  url: text,
  findings: z.array(text).min(1),
  foundBy: z.array(z.uuid()),
  takenOut: z.boolean(),
  usable: z.boolean(),
  // Why it is not usable.
  reason: text.optional(),
});

export type KnownBug = z.infer<typeof knownBug>;

// Something that a version found or missed, with its place.
const place = z.object({ pull: pullNumber, ...bugText.partial().shape });

export const bugTestResult = z.object({
  // How many known bugs count, and how many nobody could read.
  bugs: count,
  unread: count,
  versions: z.array(
    z.object({
      found: count,
      others: count,
      // `known` is absent when Ducky could not read any of it.
      cost: cost.optional(),
      // In milliseconds, one agent after the other.
      time: z.number().min(0),
      // The known bugs that only this version found.
      only: z.array(
        place.extend({
          findings: z.array(text),
          url: text.optional(),
          textRemoved: z.literal(true).optional(),
        }),
      ),
    }),
  ),
  // Whether the difference says something. Absent with one version.
  clear: z.boolean().optional(),
  // The findings about no known bug.
  others: z.array(
    place.extend({
      label: findingLabel,
      // Which versions found it, by their place.
      versions: z.array(z.int()),
      marked: z.boolean(),
    }),
  ),
  leftOut: z.array(z.object({ pull: pullNumber, reason: text })),
  // The bot equals no version of this test any more.
  old: z.boolean(),
});

export type BugTestResult = z.infer<typeof bugTestResult>;

export const shownBugTest = z.object({
  id: z.uuid(),
  createdAt: at,
  versions: z.array(version),
  state: bugTestState,
  dropped: z.literal(true).optional(),
  // How many pull requests it has, and how many are compared or left out.
  pulls: count,
  compared: count,
  // How many agents work for it now, also after a stop.
  working: count,
  result: bugTestResult,
});

export type ShownBugTest = z.infer<typeof shownBugTest>;

export const shownBugTests = z.object({
  // All those of the project, whoever found them.
  bugs: z.array(knownBug),
  // How many more it needs before a test can start.
  missing: count,
  // Those of this bot, the latest first.
  tests: z.array(shownBugTest),
  // What similar agents cost, in dollars. Absent when Ducky does not know.
  price: z.object({
    review: z.number().min(0).optional(),
    comparison: z.number().min(0).optional(),
  }),
});

export type ShownBugTests = z.infer<typeof shownBugTests>;

export const bugTestRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    projectId: resourceId,
    botId: z.uuid(),
    // It becomes the ID of the test, so that a second click starts nothing more.
    requestId: z.uuid(),
    pulls: z.int().min(1).max(mostCases),
    // The change to compare with the bot as it is.
    change: version.optional(),
  }),
  z.strictObject({ type: z.literal("stop"), id: z.uuid() }),
  z.strictObject({ type: z.literal("drop"), id: z.uuid() }),
  z.strictObject({
    ...{ type: z.literal("mark"), id: z.uuid(), pull: pullNumber },
    ...{ label: findingLabel, real: z.boolean() },
  }),
  z.strictObject({
    type: z.literal("bug"),
    projectId: resourceId,
    pull: pullNumber,
    findings: z.array(text.min(1).max(200)).min(1).max(1000),
    out: z.boolean(),
  }),
]);

export type BugTestRequest = z.infer<typeof bugTestRequest>;

// What the agent that compares sends, once.
export const sentComparison = z.strictObject({
  rows: z
    .array(
      z.strictObject({
        findings: z.array(text.max(100)).min(1).max(1000),
        bug: text.max(100).optional(),
      }),
    )
    .max(1000),
  unread: z.array(text.max(100)).max(1000).optional(),
});

export type SentComparison = z.infer<typeof sentComparison>;
