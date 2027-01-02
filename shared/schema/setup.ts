import { z } from "zod";
import { text } from "./basics.ts";

// What the command reads about the setup of Ducky. The service decides every text and every
// allowed value, so that the command and the page say the same.

// One value, or a list such as the reviewers.
export const setupValue = z.union([text, z.array(text)]);

export type SetupValue = z.infer<typeof setupValue>;

export const allowed = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("choice"),
    of: z.array(z.object({ value: text, name: text })),
  }),
  z.object({
    kind: z.literal("number"),
    ...{ min: z.number(), max: z.number() },
    // What takes the place of a number, such as "none".
    words: z.array(text).optional(),
  }),
  z.object({
    kind: z.literal("list"),
    most: z.number(),
    // Absent when the owner writes the values, such as paths.
    of: z.array(text).optional(),
  }),
  z.object({
    kind: z.literal("text"),
    most: z.number(),
    // The form of the text, in words.
    form: text.optional(),
  }),
]);

export type Allowed = z.infer<typeof allowed>;

export const setupRow = z.object({
  key: text,
  name: text,
  value: setupValue,
  // The default.
  first: setupValue.optional(),
  allowed: allowed.optional(),
  // The command that changes it.
  change: text.optional(),
});

export type SetupRow = z.infer<typeof setupRow>;

export const setupSection = z.object({
  title: text.optional(),
  note: text.optional(),
  rows: z.array(setupRow),
});

export type SetupSection = z.infer<typeof setupSection>;

export const setupAnswer = z.object({
  title: text,
  sections: z.array(setupSection),
});

export type SetupAnswer = z.infer<typeof setupAnswer>;

export const setupPart = z.enum([
  ...["settings", "projects", "bots", "teams", "computers"],
  ...["devices", "accounts", "lists", "learned", "update"],
] as const);

export type SetupPart = z.infer<typeof setupPart>;
