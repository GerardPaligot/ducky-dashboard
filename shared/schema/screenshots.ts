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
  // The launch of the test that took it, and the commit that it tested. Absent in one from
  // before the proofs.
  ...{ from: text.optional(), commit: text.optional() },
});

export type ScreenshotPair = z.infer<typeof screenshotPair>;

export const video = z.object({
  src: text,
  type: z.enum(["video/mp4", "video/webm"]),
  seconds: z.number(),
  ...{ title: text, from: text, commit: text },
});

export type Video = z.infer<typeof video>;

// Those of the latest test of a pull request.
export const screenshots = z.object({
  // The pull request, or `run:` and the workflow while it has none.
  url: text,
  commit: text,
  // The pull request has another commit since.
  outdated: z.boolean(),
  takenAt: text,
  // The most important first. Empty when Ducky could take none.
  pairs: z.array(screenshotPair),
  video: video.optional(),
  // Why Ducky did not take the last video that a test left, and which test.
  noVideo: z.object({ from: text, why: text }).optional(),
  // What Ducky left out, and why.
  note: text.optional(),
});

export type Screenshots = z.infer<typeof screenshots>;
