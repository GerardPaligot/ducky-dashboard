import { z } from "zod";
import { text } from "./basics.ts";

// What a pull request changes on screen, before and after it.

const size = z.enum(["wide", "phone"]);

export const screenshot = z.object({
  src: text,
  width: z.number(),
  height: z.number(),
});

export type Screenshot = z.infer<typeof screenshot>;

export const screenshotPair = z.object({
  ...{ title: text, size },
  // Absent when there is none, and then `missing` can say why.
  before: screenshot.optional(),
  after: screenshot.optional(),
  missing: text.optional(),
});

export type ScreenshotPair = z.infer<typeof screenshotPair>;

// Those of the latest test of a pull request.
export const screenshots = z.object({
  // The pull request.
  url: text,
  commit: text,
  // The pull request has another commit since.
  outdated: z.boolean(),
  takenAt: text,
  // The most important first. Empty when Ducky could take none.
  pairs: z.array(screenshotPair),
  // What Ducky left out, and why.
  note: text.optional(),
});

export type Screenshots = z.infer<typeof screenshots>;
