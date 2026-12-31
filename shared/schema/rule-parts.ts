import { z } from "zod";
import { text } from "./basics.ts";

// The parts that a rule of the reviews and a cleanup share.

// Five of them still fit in one prompt.
export const ruleTextLimit = 400;

export const line = (most: number) =>
  text
    .trim()
    .min(1)
    .max(most)
    .regex(/^[^\p{Cc}]*$/u, "Use one line without control characters.");

export const ruleText = (most = ruleTextLimit) =>
  text
    .trim()
    .min(1)
    .max(most)
    .regex(/^[^\0]*$/u);

// Inside the repository.
export const file = line(160).regex(
  /^(?![/~\\])(?!.*(^|\/)\.\.?(\/|$))[^\\:<>"|?*`]+$/u,
  "Give the path of a file inside the repository.",
);

// How the project prevents a mistake, the strongest first. Only a text needs somebody who
// reads it.
export const ruleHow = z.enum(["structure", "type", "check", "test", "text"]);

export type RuleHow = z.infer<typeof ruleHow>;

// What every new rule can say beside its text. One from before has neither.
export const ruleReasons = {
  // Why no check and no test can do it. Only for a text.
  why: line(200).optional(),
  // The text that goes away because of this rule.
  replaces: z.object({ file, text: ruleText() }).optional(),
};

// What a review looks at. It outlives the names and the kinds of the bots.
export const subject = z.enum([
  ...(["code", "speed", "simplicity", "architecture"] as const),
  ...(["documentation", "behavior", "tests", "interface", "security"] as const),
]);

export type Subject = z.infer<typeof subject>;

// How a rule of the project does. `shared/learned-rules.ts` has the limits.
export const ruleState = z.enum(["back", "early", "less", "never", "gone"]);

export type RuleState = z.infer<typeof ruleState>;

// In how many of the pull requests that count the mistake was.
const seenIn = z.object({
  count: z.int().min(0),
  of: z.int().min(0),
});

// The rule that a proposal changes, as it was when the proposal came.
export const ruleToday = z.object({
  ...{ text: ruleText(), file, how: ruleHow, since: seenIn, before: seenIn },
  // Its words in that file, which the agent quoted. Ducky cannot tell if they are of this
  // rule, so the owner and the writer see both.
  quote: ruleText(200),
});

export type RuleToday = z.infer<typeof ruleToday>;

// What an answer has to say about `why`. Undefined when nothing is wrong.
export const whyProblem = ({ how, why }: { how: RuleHow; why?: string }) =>
  how === "text"
    ? why === undefined
      ? "Say why no check or test can do it."
      : undefined
    : why === undefined
      ? undefined
      : "Only a text has a `why`.";

export const cleanupKind = z.enum([
  ...(["duplicate", "unused", "workaround", "disabled"] as const),
  ...(["long", "twoWays", "comment", "enforced"] as const),
]);

export type CleanupKind = z.infer<typeof cleanupKind>;

export const whatLimit = 700;

export const mostPlaces = 200;

export const cleanupFields = {
  kind: cleanupKind,
  title: line(100),
  // What is wrong.
  wrong: line(500),
  // What the cleanup does.
  what: ruleText(whatLimit),
  // What gets better, and what can break.
  gain: line(300),
  risk: line(300),
  places: z
    .array(z.object({ file, line: z.int().positive().optional() }))
    .min(1)
    .max(mostPlaces),
  // What prevents it from coming back. Every kind has it, except "enforced".
  rule: z
    .object({ how: ruleHow, text: ruleText(), file, ...ruleReasons })
    .optional(),
  // Only for a text that something enforces already: what does, and how it was proved.
  enforced: z
    .object({
      how: ruleHow.exclude(["text"]),
      name: line(200),
      proof: line(400),
    })
    .optional(),
};

// One thing that is worth a cleanup.
export const cleanupText = z.object(cleanupFields);

export type CleanupText = z.infer<typeof cleanupText>;
