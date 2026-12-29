import { z } from "zod";

// What a reviewer says that a finding is. The final check can judge it differently, with
// `importance` in `results.ts`.
export const findingKind = z.enum(["bug", "test", "improvement"]);

export type FindingKind = z.infer<typeof findingKind>;

// Which findings the author gets by itself: all of them, or only the bugs and the missing
// tests.
export const corrects = z.enum(["all", "bugs"]);

export type Corrects = z.infer<typeof corrects>;
