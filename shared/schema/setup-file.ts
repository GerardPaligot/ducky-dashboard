import { z } from "zod";
import { text } from "./basics.ts";
import { nameLimit } from "./bots.ts";
import { harness } from "./harness.ts";
import { kinds } from "./kinds.ts";
import { ownJob } from "./own-job.ts";
import { pictures } from "./pictures.ts";
import { profiles } from "./profiles.ts";
import { mostLines, mostPaths } from "./rules.ts";
import { toolRef } from "./tools.ts";

// The bots and the settings of a project or a team, for another one. A bot has its name in the
// place of its ID. Every object is strict, so that a file never brings an account, a computer,
// a command, a path of a computer, a repository or a list of tasks.

export const fileFormat = 1;

// In characters, because a request has at most 1 MB.
export const fileLimit = 900_000;

export const mostFileBots = 100;

// Null is for a value that the bot does not have. An absent one changes nothing.
const fileBot = z.strictObject({
  name: text.trim().min(1).max(nameLimit),
  picture: z.enum(pictures),
  kind: z.enum(kinds.map((k) => k.id)),
  tool: toolRef.shape.orchestrator,
  provider: toolRef.shape.provider,
  model: text.nullable().optional(),
  reasoning: text.nullable().optional(),
  instructions: text,
  comments: z.boolean(),
  createsIssues: z.boolean().optional(),
  format: text.nullable().optional(),
  job: ownJob.optional(),
  // When it reviews, for a reviewer of the workflow. Without files and lines, always.
  review: z
    .strictObject({
      files: z.array(text).max(mostPaths),
      lines: z.int().min(1).max(mostLines).nullable(),
      use: z.enum(profiles.map((p) => p.id)).optional(),
    })
    .optional(),
});

export type FileBot = z.infer<typeof fileBot>;

export const setupFile = z.strictObject({
  ducky: z.literal("setup"),
  format: z.literal(fileFormat),
  writtenBy: z.strictObject({
    version: text.regex(/^[\w.+-]{1,40}$/),
    commit: text.regex(/^[\da-f]{7,40}$/).optional(),
  }),
  kind: z.enum(["project", "team"]),
  bots: z.array(fileBot).max(mostFileBots),
  // By the key of `ducky settings`.
  settings: z.record(text, z.union([text, z.array(text), harness])),
});

export type SetupFile = z.infer<typeof setupFile>;

export const applyRequest = z.strictObject({
  // The same one again changes nothing.
  id: z.uuid(),
  sourceId: text.min(1),
  file: z.unknown(),
  // What the owner saw.
  seen: text,
  // The IDs of the new bots, by name.
  ids: z.record(text, z.uuid()),
});

export type ApplyRequest = z.infer<typeof applyRequest>;
