import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { orchestratorId, provider } from "./tools.ts";

// The ID that the tool gives to an account.
export const accountId = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);

const account = z.object({
  id: accountId,
  // Can be an email address, so it stays out of prompts, titles and logs.
  name: text,
  // False when the tool reports it signed out or unavailable.
  usable: z.boolean(),
  // True when Ducky could not check it. It may belong to another provider.
  unread: z.boolean().optional(),
  // Its tool does not list its accounts, so this is the active one. Its ID is "active".
  unlisted: z.literal(true).optional(),
});

export type Account = z.infer<typeof account>;

export const accountChoices = z.object({
  accounts: z.array(account),
  // The checkout that `preferred` belongs to.
  sourceId: resourceId.optional(),
  preferred: accountId.optional(),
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
