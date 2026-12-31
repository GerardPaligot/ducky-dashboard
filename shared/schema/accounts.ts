import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { orchestratorId, provider } from "./tools.ts";

// The ID that the tool gives to an account.
export const accountId = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);

export const account = z.object({
  id: accountId,
  // Can be an email address, so it stays out of prompts, titles and logs.
  name: text,
  // False when the tool reports it signed out or unavailable.
  usable: z.boolean(),
  // True when Ducky could not check it. It may belong to another provider.
  unread: z.boolean().optional(),
  // Its tool does not list its accounts, so this is the active one. Its ID is "active".
  unlisted: z.literal(true).optional(),
  // The one that a start uses when nobody chose.
  usual: z.literal(true).optional(),
});

export type Account = z.infer<typeof account>;

// What a start finds on another computer for an account of this Mac: the same one, one that the
// owner allowed, or the usual one there. The others start nothing.
export const thereState = z.enum([
  ...["same", "allowed", "usual"],
  ...["missing", "signedOut", "unread", "noTool"],
] as const);

export type ThereState = z.infer<typeof thereState>;

// Whether the account is what a start lacks there, and not its tool.
export const lacksAccount = (state: ThereState | "away") =>
  state === "missing" || state === "signedOut" || state === "unread";

export const accountChoices = z.object({
  accounts: z.array(account),
  // The checkout that `preferred` belongs to.
  sourceId: resourceId.optional(),
  preferred: accountId.optional(),
  // Only for an account of this Mac on another computer.
  there: z
    .object({
      state: thereState,
      // Its ID there, when a start can use it.
      account: accountId.optional(),
      problem: text.optional(),
    })
    .optional(),
});

export type AccountChoices = z.infer<typeof accountChoices>;

export const accountDefault = z.strictObject({
  sourceId: resourceId,
  orchestrator: orchestratorId,
  provider,
  // null removes the default.
  account: accountId.nullable(),
});

export type AccountDefault = z.infer<typeof accountDefault>;
