import { z } from "zod";
import { commitId, text } from "./basics.ts";

const version = z.object({ commit: commitId, date: text.optional() });

// An older version reads them after a return, so a new one would hide the run from it.
// `check` is the build. Only a local commit is also tested there.
const step = z.enum(["start", "download", "install", "check", "restart"]);

export type Step = z.infer<typeof step>;

export const progress = z.object({
  commit: commitId,
  step: z.enum([...step.options, "done", "failed"]),
  at: z.iso.datetime(),
  // Why it failed, or what to know about a release that worked.
  message: text.optional(),
  // The step that failed.
  during: step.optional(),
  // The new version was tried, and the previous one is live again.
  wentBack: z.literal(true).optional(),
});

export type Progress = z.infer<typeof progress>;

export const updateStatus = z.object({
  live: version,
  previous: version
    .extend({
      // The date of the database copy that a rollback may have to use.
      restores: text.optional(),
      // Set when another version set up the macOS services.
      services: z.boolean().optional(),
    })
    .optional(),
  offer: version
    .extend({
      changes: z.array(z.object({ title: text, url: text.optional() })),
      // Set when the VPS needs its own release.
      gateway: z.boolean(),
      // Set when the page cannot install this update.
      commands: z.array(text).optional(),
      // Its files, packages and page are complete, so only the restart is left.
      ready: z.literal(true).optional(),
    })
    .optional(),
  // A version is being prepared in the background. During a run, only the one it waits for.
  preparing: z.literal(true).optional(),
  // The latest commit of main, when it is newer and cannot be offered.
  held: z
    .object({ commit: commitId, ci: z.enum(["pending", "failed", "none"]) })
    .optional(),
  problem: text.optional(),
  run: progress.extend({ active: z.boolean() }).optional(),
  // Requests that the restart waits for.
  sending: z.number(),
});

export type UpdateStatus = z.infer<typeof updateStatus>;

export const updateRequest = z.strictObject({
  type: z.enum(["update", "rollback"]),
  commit: commitId,
});

export type UpdateRequest = z.infer<typeof updateRequest>;
