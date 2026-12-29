import { z } from "zod";
import { lineLimit, oneLineOf } from "./basics.ts";

// The subjects of a review of the Architect, in its order. The part of a finding is not its
// kind, which says what is corrected.
export const allParts = [
  "architecture",
  "simplicity",
  "documentation",
] as const;

export const part = z.enum(allParts);

export type Part = z.infer<typeof part>;

export const listParts = (parts: readonly string[]) =>
  new Intl.ListFormat("en").format(parts);

// What an Architect does on a pull request, in a sentence. Here, because the list of the
// uses needs it before anything that imports that list.
export const purposeOf = (parts: readonly Part[]) =>
  `Review the ${listParts(parts)}, without editing code.`;

// What a report says about one part, also without a finding there.
export const partRow = z.strictObject({
  part,
  checked: oneLineOf(lineLimit),
  // How many findings were over the limit of the part.
  leftOut: z.int().min(0).max(1000),
});

export type PartRow = z.infer<typeof partRow>;
