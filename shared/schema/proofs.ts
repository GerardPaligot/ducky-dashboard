import { z } from "zod";
import { commitId, oneLineOf } from "./basics.ts";

// How somebody proves that something is so. It does not say what it is about.

const line = oneLineOf(300);

// `run` is a command, and `steps` the steps in the product. `code` is the input and the path
// in the code, for who may only read.
export const proofWay = z.enum(["run", "steps", "code"]);

export type ProofWay = z.infer<typeof proofWay>;

export const proof = z.object({
  way: proofWay,
  how: line,
  // What the command printed, what happened, or the wrong result.
  result: line,
});

export type Proof = z.infer<typeof proof>;

// How somebody proves one success criterion. Each kind has its own facts.

const way = z.enum(["run", "steps"]);

const range = z.strictObject({
  middle: z.number(),
  min: z.number(),
  max: z.number(),
});

const unit = oneLineOf(30);

const tried = { way, how: line, result: line };

const kinds = {
  // The same steps on the base branch and on the change.
  bug: z.strictObject({
    ...{ kind: z.literal("bug"), ...tried },
    ...{ before: line.optional(), notSeenBefore: line.optional() },
  }),
  speed: z.strictObject({
    ...{ kind: z.literal("speed"), ...tried, unit },
    ...{ runs: z.int().min(1).max(1000), before: range, after: range },
  }),
  data: z.strictObject({
    ...{ kind: z.literal("data"), ...tried, unit },
    before: z.int().min(0),
    after: z.int().min(0),
    errors: z.int().min(0),
  }),
  // The titles in the names of the files, for both sizes.
  screen: z.strictObject({
    ...{ kind: z.literal("screen"), ...tried },
    images: z.array(oneLineOf(80)).max(6),
    video: z.literal(true).optional(),
  }),
  // The numbers are in `goals` of the same report.
  goal: z.strictObject({ kind: z.literal("goal"), goal: oneLineOf(60) }),
  // Only for what nobody can see by using the product.
  code: z.strictObject({ kind: z.literal("code"), how: line, result: line }),
  other: z.strictObject({ kind: z.literal("other"), ...tried }),
};

export const criterionProof = z.discriminatedUnion("kind", [
  kinds.bug,
  kinds.speed,
  kinds.data,
  kinds.screen,
  kinds.goal,
  kinds.code,
  kinds.other,
]);

export type CriterionProof = z.infer<typeof criterionProof>;

// What a final check proves itself, because it runs nothing.
const ownProof = z.discriminatedUnion("kind", [
  kinds.code,
  z.strictObject({
    ...{ kind: z.literal("ci"), check: oneLineOf(200), how: line },
  }),
]);

export type OwnProof = z.infer<typeof ownProof>;

// The highest number of a line, and so the most lines of one list. An answer needs a row for
// each one.
export const mostLines = 100;

const number = z.int().min(1).max(mostLines);

const state = z.enum(["works", "does not work", "not checked"]);

export type CriterionState = z.infer<typeof state>;

const criterionRow = z.strictObject({
  ...{ number, about: line, state },
  // The report whose proof counts, and the number that this report gave it.
  ...{ from: z.uuid().optional(), of: number.optional() },
  ...{ proof: ownProof.optional(), why: line.optional() },
});

// Removes line `number`, because it only repeats line `sameAs`.
const repeatedRow = z.strictObject({ number, sameAs: number });

// The list that a final check sends back.
export const sentRows = z
  .array(z.union([criterionRow, repeatedRow]))
  .min(1)
  .max(mostLines);

export type SentRow = z.infer<typeof sentRows>[number];

// The last list of a workflow. A removed line keeps its words, so that a later report finds
// the line that took its place.
export const checkProof = z.object({
  ...{ runId: z.uuid(), requestId: z.uuid() },
  ...{ at: z.iso.datetime(), commit: commitId },
  rows: z.array(
    z.union([
      z.object({
        ...{ number: z.number(), sameAs: z.number() },
        about: z.string().optional(),
      }),
      z.object({
        ...criterionRow.shape,
        ...{ number: z.number(), about: z.string().optional() },
        // It had a proof of the final check, whose texts are gone.
        proven: z.literal(true).optional(),
      }),
    ]),
  ),
});

export type CheckProof = z.infer<typeof checkProof>;

// What a report said about each line, which stays when its texts are gone. `number` is the
// one of the bot, and `line` the one of the list of Ducky.
export const told = z.array(
  z.object({
    ...{ number: z.number(), line: z.number() },
    state: z.enum(["met", "not met", "not checked"]),
    proven: z.boolean(),
  }),
);

export type Told = z.infer<typeof told>;

export const proofCounts = z.object({
  ...{ proven: z.number(), failed: z.number(), unchecked: z.number() },
  // The one of the last list of a final check.
  commit: commitId.optional(),
});

export type ProofCounts = z.infer<typeof proofCounts>;
