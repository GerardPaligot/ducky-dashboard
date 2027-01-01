import { z } from "zod";
import { designs } from "../designs.ts";
import { accountId } from "./accounts.ts";
import { resourceId, text } from "./basics.ts";
import {
  format,
  instructionLimit,
  instructions,
  launchSettings,
} from "./launch.ts";
import { canReview, kinds, usesOf } from "./kinds.ts";
import { ownJob } from "./own-job.ts";
import { pictures } from "./pictures.ts";
import { profiles } from "./profiles.ts";
import { orchestratorId } from "./tools.ts";

// Where and how a bot starts its agents. The account is only an ID.
export const botSettings = z
  .strictObject({
    orchestrator: orchestratorId,
    account: accountId,
    ...launchSettings.shape,
  })
  .refine(({ model, reasoning }) => !reasoning || !!model);

export type BotSettings = z.infer<typeof botSettings>;

const use = z.enum(profiles.map((p) => p.id));

export const nameLimit = 60;

const fields = z.strictObject({
  id: z.uuid(),
  // The checkout, so two projects of the same one share their bots.
  sourceId: resourceId,
  name: text
    .trim()
    .min(1)
    .max(nameLimit)
    .regex(/^[^\x00-\x1f]*$/u),
  picture: z.enum(pictures),
  // What it can be asked to do comes from its kind.
  kind: z.enum(kinds.map((k) => k.id)),
  settings: botSettings,
  instructions: instructions.max(instructionLimit.project),
  // Whether its agents post their review on the code service. It changes nothing in
  // another use.
  comments: z.boolean(),
  // Whether it can create and edit issues on the code service, each after a yes of the
  // owner. Only for an Assistant. Absent means no.
  createsIssues: z.boolean().optional(),
  // How it writes a design. Only for an Architect. Absent means the default one.
  format: format.optional(),
  // Only for a job of the owner, and always there.
  job: ownJob.optional(),
});

// The longest job, with what a project adds. Its text goes in a piece of work with more lines.
export const jobLimit = 3000;

const hasJob = ({
  instructions,
  job,
}: Pick<z.infer<typeof fields>, "instructions" | "job">) =>
  !!job &&
  (job.skill ? !instructions : !!instructions.trim()) &&
  instructions.length <= jobLimit;

export const fitsKind = ({
  kind,
  comments,
  createsIssues,
  format,
  instructions,
  job,
}: Pick<
  z.infer<typeof fields>,
  "kind" | "comments" | "createsIssues" | "format" | "instructions" | "job"
>) =>
  (kind === "own-job" ? hasJob({ instructions, job }) : !job) &&
  (!comments || canReview(kind)) &&
  (!createsIssues || kind === "assistant") &&
  (!format || usesOf(kind).some(designs));

export const bot = fields.extend({
  // A deleted bot keeps its name and picture for the agents that it started.
  deleted: z.boolean().optional(),
  // What it did before bots had a kind, while the owner has a question to answer about it.
  // See `mergedBots`.
  was: use.optional(),
  // It got the kind of another bot in that update, and the owner did not say yet which
  // ones to keep.
  alike: z.literal(true).optional(),
});

export type Bot = z.infer<typeof bot>;

// What a new bot starts with.
export const suggestion = z.strictObject({
  sourceId: resourceId,
  use,
  settings: botSettings,
});

export type Suggestion = z.infer<typeof suggestion>;

export const botRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("save"),
    // All or none. An ID that Ducky does not know is a new bot.
    bots: z.array(fields.refine(fitsKind)).min(1).max(10),
  }),
  z.strictObject({ type: z.literal("delete"), id: z.uuid() }),
  // New names for bots of one place, all or none. Everything else of a bot stays.
  z.strictObject({
    type: z.literal("rename"),
    sourceId: resourceId,
    names: z
      .array(
        z.strictObject({ id: z.uuid(), from: text, to: fields.shape.name }),
      )
      .min(1)
      .max(1000),
  }),
  // The owner looked at these after the update, and keeps them. This answers one of the two
  // questions of `mergedBots`.
  z.strictObject({
    type: z.literal("keep"),
    question: z.enum(["alike", "instructed"]),
    ids: z.array(z.uuid()).min(1).max(1000),
  }),
  // The owner does not want the new names in this place.
  z.strictObject({ type: z.literal("keepNames"), sourceId: resourceId }),
]);

export type BotRequest = z.infer<typeof botRequest>;

export type KeepRequest = Extract<BotRequest, { type: "keep" }>;
