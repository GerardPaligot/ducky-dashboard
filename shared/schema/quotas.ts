import { z } from "zod";
import { accountId } from "./accounts.ts";
import { text } from "./basics.ts";
import { orchestratorId, provider } from "./tools.ts";

const quotaWindow = z.object({
  // "month" is a limit of what a company pays.
  kind: z.enum(["session", "week", "month"]),
  // In percent. A tool can say more than 100.
  used: z.number().min(0),
  // When it starts again. Absent when the tool does not say it.
  resetsAt: z.iso.datetime().optional(),
});

export type QuotaWindow = z.infer<typeof quotaWindow>;

// An account in one tool. It has no name, because a name can be an email address.
export const accountRef = z.object({
  orchestrator: orchestratorId,
  provider,
  account: accountId,
});

export type AccountRef = z.infer<typeof accountRef>;

// What an account used of its subscription, as its tool last said it.
export const quota = accountRef.extend({
  at: z.iso.datetime(),
  // The limits of the whole account. `groups` has those of some models only. One of the two
  // has a window.
  windows: z.array(quotaWindow),
  groups: z
    .array(z.object({ name: text, windows: z.array(quotaWindow).min(1) }))
    .optional(),
});

export type Quota = z.infer<typeof quota>;

// From this percentage, Ducky starts nothing by itself with an account. "none" for never.
export const quotaLimit = z.union([
  z.int().min(50).max(100),
  z.literal("none"),
]);

export type QuotaLimit = z.infer<typeof quotaLimit>;

export const quotas = z.object({
  accounts: z.array(quota),
  // Why a tool did not answer the last time. Its accounts then have older numbers, or none.
  errors: z.partialRecord(orchestratorId, text).optional(),
});

export type Quotas = z.infer<typeof quotas>;
