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
import { canPost, profiles } from "./profiles.ts";
import { orchestratorId } from "./tools.ts";

export const pictures = [
  "bird",
  "bot",
  "bug",
  "cat",
  "dog",
  "duck",
  "fish",
  "panda",
  "rabbit",
  "rat",
  "shell",
  "shrimp",
  "snail",
  "squirrel",
  "turtle",
  "worm",
] as const;

export type Picture = (typeof pictures)[number];

// Where and how a bot starts its agents. The account is only an ID.
const settings = z
  .strictObject({
    orchestrator: orchestratorId,
    account: accountId,
    ...launchSettings.shape,
  })
  .refine(({ model, reasoning }) => !reasoning || !!model);

export type BotSettings = z.infer<typeof settings>;

const job = z.enum(profiles.map((p) => p.id));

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
  job,
  settings,
  instructions: instructions.max(instructionLimit.project),
  // Whether its agents post their review on GitHub. Only some jobs can.
  comments: z.boolean(),
  // Whether it can create and edit issues on GitHub, each after a yes of the owner.
  // Only for the job that talks about the project. Absent means no.
  createsIssues: z.boolean().optional(),
  // How it writes a design. Only for the job that designs. Absent means the default one.
  format: format.optional(),
});

const fitsJob = ({
  job,
  comments,
  createsIssues,
  format,
}: Pick<
  z.infer<typeof fields>,
  "job" | "comments" | "createsIssues" | "format"
>) =>
  (!comments || canPost(job)) &&
  (!createsIssues || job === "project-chat") &&
  (!format || designs(job));

// A deleted bot keeps its name and picture for the agents that it started.
export const bot = fields.extend({ deleted: z.boolean().optional() });

export type Bot = z.infer<typeof bot>;

// What a new bot starts with.
export const suggestion = z.strictObject({
  sourceId: resourceId,
  job,
  settings,
});

export type Suggestion = z.infer<typeof suggestion>;

export const botRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("save"),
    // All or none. An ID that Ducky does not know is a new bot.
    bots: z.array(fields.refine(fitsJob)).min(1).max(10),
  }),
  z.strictObject({ type: z.literal("delete"), id: z.uuid() }),
]);

export type BotRequest = z.infer<typeof botRequest>;
