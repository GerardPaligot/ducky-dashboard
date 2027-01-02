import { z } from "zod";
import { commitId, text } from "./basics.ts";

// "owner/name", as the setting and the terminal give it.
export const repositoryName = z
  .string()
  .regex(/^[a-z\d][a-z\d-]*\/(?!\.{1,2}$)[\w.-]+$/i);

// The names of repositories ignore case.
export const sameRepository = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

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
  // Where the updates come from. Absent in the answer of an older version, which a page that
  // stayed open can read after a return.
  repository: repositoryName.optional(),
  // The live version comes from another repository.
  other: z.literal(true).optional(),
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
      // Set when the server that forwards to this Mac needs new files.
      gateway: z.boolean(),
      // What makes these files.
      gatewayCommands: z.array(text).optional(),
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
  // The command `ducky` in the terminal of the owner, what to do about it, and the line to copy.
  command: z
    .object({
      ...{ path: text, problem: text.optional(), line: text.optional() },
    })
    .optional(),
  // Requests that the restart waits for.
  sending: z.number(),
});

export type UpdateStatus = z.infer<typeof updateStatus>;

export const updateRequest = z.strictObject({
  type: z.enum(["update", "rollback"]),
  commit: commitId,
  // The one that the owner confirmed for this version.
  repository: repositoryName.optional(),
});

export type UpdateRequest = z.infer<typeof updateRequest>;

// What to do when a version has other files for the server that forwards to this Mac.
export const gatewayNote =
  "This update changes the gateway. Run these commands in the Ducky folder on your Mac, then release its files on your server.";

// What the owner reads before a change of the version.
export const updateWords = {
  reads:
    "Ducky reads this repository first, and installs nothing before you confirm its first version.",
  other: (repository: string) =>
    `This is the first version from ${repository}. It can run any code on this Mac. Your database, projects, bots and paired devices stay, and you can return to the previous version.`,
  away: "Ducky stays available until it restarts, then is away for a few seconds, or some minutes on a busy Mac. Running agents are not affected.",
  // `when` is the date of the copy.
  restores: (when: string) =>
    `The database changed its format since then. If the previous version cannot read it, Ducky uses the copy of ${when}. You would lose what you changed in Ducky after that, such as project links and paired devices.`,
  kept: "The changes that you made in Ducky since then are kept.",
  services:
    "The previous version was made for another version of the macOS services. Ducky keeps the current services. If something does not work, update again.",
};

// Null returns to the repository of package.json.
export const repositoryRequest = z.strictObject({
  repository: repositoryName.nullable(),
});

export type RepositoryRequest = z.infer<typeof repositoryRequest>;
