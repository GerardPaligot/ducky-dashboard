import { z } from "zod";
import { text } from "./basics.ts";

// A decision of the owner, copied from the work where it was made.

export const choiceKind = z.enum([
  ...(["check", "block", "design", "completion", "evaluation"] as const),
  ...(["plan", "rule", "question"] as const),
]);

export type ChoiceKind = z.infer<typeof choiceKind>;

// `kept` is aside for a test, and no prompt has it before. `given` was in one. A `correction`
// is a kept one that showed a wrong principle. A `void` one counts for nothing any more.
export const choiceUse = z.enum(["new", "given", "kept", "correction", "void"]);

export type ChoiceUse = z.infer<typeof choiceUse>;

export const choice = z.object({
  // It says where it comes from, so the same decision is never there twice.
  id: text,
  projectId: z.uuid(),
  at: z.iso.datetime(),
  kind: choiceKind,
  // What the owner was asked, with what was recommended.
  asked: text,
  said: text,
  // The owner clicked instead of writing, or took the recommendation as it was.
  click: z.boolean(),
  runId: z.uuid().optional(),
  pull: z.number().optional(),
  use: choiceUse,
});

export type Choice = z.infer<typeof choice>;

// The kinds where the owner changes the work of a bot. The others answer a question, or are
// a new wish.
export const correctionKinds: ChoiceKind[] = ["check", "completion", "design"];

// What the owner wrote to correct a bot, for the page.
export const ownCorrection = z.object({
  id: text,
  at: z.iso.datetime(),
  kind: choiceKind,
  said: text,
  runId: z.uuid().optional(),
  // One is enough for a rule.
  never: z.boolean(),
  // An accepted rule has it.
  used: z.boolean(),
});

export type OwnCorrection = z.infer<typeof ownCorrection>;
