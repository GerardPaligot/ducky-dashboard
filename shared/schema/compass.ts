import { z } from "zod";
import { commitId, oneLineOf, text } from "./basics.ts";
import { proposalState } from "./proposals.ts";

// The principles and the goals of a project, in two files of its repository. In the code, the
// two files are the compass.

export const compassKind = z.enum(["principles", "goals"]);

export type CompassKind = z.infer<typeof compassKind>;

export const compassLimits = {
  principles: 8,
  goals: 6,
  questions: 5,
  // The characters of a file, so that a bot reads it before each choice that matters.
  file: 6000,
  name: 60,
  field: 300,
  path: 120,
  // How many decisions Ducky keeps aside at most, and how many a test needs.
  kept: 10,
  tested: 5,
};

export const compassPaths = {
  principles: "docs/principles.md",
  goals: "docs/goals.md",
};

const at = z.iso.datetime();

// Its identity in its file. A bot writes it between brackets.
export const compassName = oneLineOf(compassLimits.name).regex(
  /^[^()#`][^()`]*$/u,
  "Use a name without brackets, # or `.",
);

const field = oneLineOf(compassLimits.field);

const words = text
  .trim()
  .min(1)
  .max(1500)
  .regex(/^[^\0]*$/u);

export const principleFields = z.strictObject({
  when: field,
  choose: field,
  over: field,
  cost: field,
});

export const goalFields = z.strictObject({
  for: field,
  measure: field,
  command: field.optional(),
  today: field,
  next: field.optional(),
  target: field.optional(),
  guard: field,
});

// Any of these can be missing in a file that a person wrote.
const fields = z.record(z.string(), z.string());

export type CompassFields = z.infer<typeof fields>;

// Where a proposal comes from: a decision of the owner, or a comment that a person wrote.
const source = z.union([
  z.strictObject({ choice: z.string().min(1).max(200) }),
  z.strictObject({
    comment: z.int().positive(),
    pull: z.int().positive(),
  }),
]);

export type CompassSource = z.infer<typeof source>;

const sources = z.array(source).max(40);

const changes = z.enum(["new", "changed"]);

const removal = z.strictObject({
  change: z.literal("removed"),
  name: compassName,
  sources,
});

// What the agent says about today's number of a goal.
const today = z.union([
  z.strictObject({
    number: z.number(),
    unit: oneLineOf(30),
    // What the command printed. The owner reads it.
    printed: words,
  }),
  // The smallest step that would give the number.
  z.strictObject({ notMeasured: oneLineOf(200), next: field }),
]);

// What the agent that proposes sends. Only the owner chooses a target, so it has no place here.
export const compassAnswer = z.strictObject({
  principles: z
    .array(
      z.discriminatedUnion("change", [
        z.strictObject({
          ...{ change: changes, name: compassName, sources },
          ...principleFields.shape,
        }),
        removal,
      ]),
    )
    .max(compassLimits.principles),
  goals: z
    .array(
      z.discriminatedUnion("change", [
        z.strictObject({
          ...{
            change: changes,
            name: compassName,
            sources: sources.default([]),
          },
          ...{ for: field, measure: field, command: field.optional() },
          ...{ today, guard: field },
        }),
        removal,
      ]),
    )
    .max(compassLimits.goals),
  questions: z
    .array(
      z.strictObject({
        situation: words,
        options: z.array(field).min(2).max(4),
      }),
    )
    .max(compassLimits.questions),
});

export type CompassAnswer = z.infer<typeof compassAnswer>;

export const compassLine = z.object({
  id: z.uuid(),
  name: text,
  // "kept" for one of the file that stays as it is, which the owner can move.
  change: z.enum(["kept", "new", "changed", "removed"]),
  fields,
  // What the file has now, and its place there. Absent for a new one.
  before: fields.optional(),
  raw: text.optional(),
  place: z.number().optional(),
  sources: z.array(
    z.object({
      choice: text.optional(),
      comment: z.number().optional(),
      pull: z.number().optional(),
      url: text.optional(),
    }),
  ),
  // It comes from one decision only.
  single: z.boolean(),
  printed: text.optional(),
  answer: z.enum(["accepted", "refused"]).optional(),
});

export type CompassLine = z.infer<typeof compassLine>;

const question = z.object({
  id: z.uuid(),
  situation: text,
  options: z.array(text),
  answer: text.optional(),
});

export type CompassQuestion = z.infer<typeof question>;

// A line that the owner refused, for the next proposals.
export const refusedLine = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  kind: compassKind,
  change: compassLine.shape.change,
  name: text,
  fields,
});

export type RefusedLine = z.infer<typeof refusedLine>;

const base = z.object({
  commit: commitId,
  // The SHA-256 of each file. Null for one that was not there.
  principles: text.nullable(),
  goals: text.nullable(),
  // How long the introduction of each file is, which Apply keeps.
  starts: z.object({ principles: z.number(), goals: z.number() }),
});

export const compass = z.object({
  // The request ID of its launch.
  id: z.uuid(),
  projectId: z.uuid(),
  createdAt: at,
  // What it compares the files with. Absent until its agent works.
  base: base.optional(),
  // The files that Apply gave to its agent. The owner can choose others meanwhile.
  paths: z.object({ principles: text, goals: text }).optional(),
  principles: z.array(compassLine),
  goals: z.array(compassLine),
  questions: z.array(question),
  state: proposalState(refusedLine),
});

export type Compass = z.infer<typeof compass>;

// A decision of the owner that became a situation with options, for the test.
export const compassCase = z.object({
  situation: text,
  options: z.array(text).min(2).max(4),
  // The one that the owner chose.
  owner: z.int().min(0).max(3),
});

export type CompassCase = z.infer<typeof compassCase>;

// What the agent that writes the situations sends.
export const casesAnswer = z.strictObject({
  cases: z
    .array(
      z.union([
        z.strictObject({
          id: z.uuid(),
          situation: words,
          options: z.array(field).min(2).max(4),
          chosen: z.int().min(0).max(3),
        }),
        // Nothing in it can be asked without saying the answer.
        z.strictObject({ id: z.uuid(), unusable: oneLineOf(200) }),
      ]),
    )
    .min(1)
    .max(compassLimits.kept),
});

export type CasesAnswer = z.infer<typeof casesAnswer>;

// What the agent of the test sends. Ducky compares, so it has no score.
export const testAnswer = z.strictObject({
  answers: z
    .array(
      z.strictObject({
        id: z.uuid(),
        option: z.int().min(0).max(3),
        principle: compassName.nullable(),
      }),
    )
    .min(1)
    .max(compassLimits.kept),
});

export type TestAnswer = z.infer<typeof testAnswer>;

export const testResult = z.enum(["like", "different", "none"]);

export type TestResult = z.infer<typeof testResult>;

const testCase = z.object({
  id: z.uuid(),
  choiceId: text,
  // The options in the order that the agent of the test reads them.
  order: z.array(z.number()),
  answer: z.number().optional(),
  principle: text.optional(),
  result: testResult.optional(),
  // What the owner says about a different one: the principle is wrong, or their old answer.
  judged: z.enum(["principle", "answer"]).optional(),
});

export type TestCase = z.infer<typeof testCase>;

export const testState = z.discriminatedUnion("kind", [
  // Its first agent makes situations of the decisions.
  z.object({ kind: z.literal("writing") }),
  z.object({ kind: z.literal("testing"), launch: z.uuid() }),
  // `few` when there were not enough decisions.
  z.object({
    ...{ kind: z.literal("stopped"), at, reason: text },
    few: z.literal(true).optional(),
  }),
  // `launch` is its second agent.
  z.object({ kind: z.literal("done"), at, launch: z.uuid() }),
]);

export const compassTest = z.object({
  // The request ID of the agent that writes the situations.
  id: z.uuid(),
  projectId: z.uuid(),
  createdAt: at,
  // The SHA-256 of the principles that it is about, and their text as the agent reads it.
  version: text,
  text,
  // "file", or the ID of a proposal.
  from: text,
  state: testState,
  cases: z.array(testCase),
});

export type CompassTest = z.infer<typeof compassTest>;

const path = oneLineOf(compassLimits.path)
  .regex(
    // It becomes a part of a command, between single quotes.
    /^(?!.*(^|\/)\.\.?(\/|$))[\p{L}\p{N}._][\p{L}\p{M}\p{N} ._/@+-]*$/u,
    "Give the path of a file inside the repository, with only letters, numbers, spaces and . _ - + @ in its names.",
  )
  .regex(/\.md$/u, "The file has to end with .md.");

export const compassRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("propose"), projectId: z.uuid() }),
  z.strictObject({
    ...{ type: z.literal("decide"), id: z.uuid(), line: z.uuid() },
    // Without it, the owner takes their decision back.
    answer: z.enum(["accepted", "refused"]).optional(),
    // The line in the words of the owner. A goal can have its target here.
    fields: z.union([principleFields, goalFields]).optional(),
  }),
  z.strictObject({
    ...{ type: z.literal("order"), id: z.uuid(), kind: compassKind },
    lines: z
      .array(z.uuid())
      .max(compassLimits.principles + compassLimits.goals + 2),
  }),
  z.strictObject({
    ...{ type: z.literal("answer"), id: z.uuid(), question: z.uuid() },
    text: words,
  }),
  z
    .strictObject({
      ...{ type: z.literal("paths"), projectId: z.uuid() },
      ...{ principles: path, goals: path },
    })
    .refine((p) => p.principles.toLowerCase() !== p.goals.toLowerCase(), {
      message: "Give each file its own path.",
    }),
  z.strictObject({
    ...{ type: z.literal("test"), projectId: z.uuid() },
    proposal: z.uuid().optional(),
  }),
  z.strictObject({
    ...{ type: z.literal("judge"), test: z.uuid(), case: z.uuid() },
    wrong: z.enum(["principle", "answer"]),
  }),
  z.strictObject({ type: z.literal("close"), id: z.uuid() }),
  z.strictObject({ type: z.literal("reopen"), id: z.uuid() }),
]);

export type CompassRequest = z.infer<typeof compassRequest>;

// One file of the default branch, as the page shows it.
export const shownFile = z.object({
  path: text,
  state: z.enum(["ready", "missing", "long", "unreadable"]),
  lines: z.array(z.object({ name: text, fields })),
  url: text.optional(),
});

export type ShownFile = z.infer<typeof shownFile>;

const count = z.object({
  name: text,
  // The works where a bot named it, and those where the owner then decided otherwise.
  named: z.number(),
  otherwise: z.number(),
});

export const compassCounts = z.object({
  principles: z.array(count),
  // The choices where a bot said that no principle applied.
  none: z.number(),
});

export type CompassCounts = z.infer<typeof compassCounts>;

export const shownTest = compassTest
  .pick({ id: true, createdAt: true, state: true, from: true })
  .extend({
    // The principles changed since.
    old: z.boolean(),
    ...{ like: z.number(), different: z.number(), none: z.number() },
    cases: z.array(
      z.object({
        id: z.uuid(),
        situation: text,
        // The options that the owner and the agent chose.
        ...{ owner: text, bot: text, principle: text.optional() },
        judged: testCase.shape.judged,
      }),
    ),
  });

export type ShownTest = z.infer<typeof shownTest>;

// What the dialog of a project shows.
export const compassView = z.object({
  projectId: z.uuid(),
  files: z.object({ principles: shownFile, goals: shownFile }),
  counts: compassCounts,
  // How many decisions wait for a test, which no proposal gets.
  kept: z.number(),
  proposal: compass.optional(),
  // The decisions that it names, by their ID.
  decisions: z.record(
    text,
    z.object({ ...{ asked: text, said: text }, at: text }),
  ),
  test: shownTest.optional(),
  // The owner accepted principles that the file does not have yet, so a test can ask them.
  testable: z.boolean(),
});

export type CompassView = z.infer<typeof compassView>;

// What the line of a project and Needs you say, without a text of a proposal.
export const compassHead = z.object({
  projectId: z.uuid(),
  id: z.uuid().optional(),
  state: z
    .enum([
      ...["waiting", "working", "stopped", "proposed", "empty", "applied"],
    ] as const)
    .optional(),
  // How many lines and questions wait for the owner.
  waits: z.number(),
  // The request ID of the launch that writes the accepted lines.
  launch: z.uuid().optional(),
  at: at.optional(),
  test: z.enum(["writing", "testing", "stopped", "done"]).optional(),
});

export type CompassHead = z.infer<typeof compassHead>;
