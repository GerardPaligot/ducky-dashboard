import { z } from "zod";
import { type Quota } from "../../shared/schema/quotas.ts";
import { type Provider } from "../../shared/schema/tools.ts";

export const accountState = z.object({
  accounts: z.array(
    z.object({
      id: z.string().min(1),
      email: z.string(),
      displayName: z.string().nullish(),
      organizationName: z.string().nullish(),
      workspaceLabel: z.string().nullish(),
      needsSignIn: z.boolean().optional(),
    }),
  ),
  activeAccountId: z.string().nullable(),
  // Claude Code.
  systemDefaultEmail: z.string().nullish(),
  systemDefaultNeedsSignIn: z.string().optional(),
  // Codex.
  systemDefault: z
    .object({ authKind: z.string(), email: z.string().nullish() })
    .optional(),
});

// Times are in milliseconds.
const limitWindow = z
  .object({ usedPercent: z.number(), resetsAt: z.number().nullish() })
  .nullish();

const limitReading = z
  .object({
    ...{ session: limitWindow, weekly: limitWindow, monthly: limitWindow },
    updatedAt: z.number(),
    usageMetadata: z
      .object({
        // The account that the numbers are about. Its ID is null for the own sign-in of the
        // provider.
        readingAccount: z
          .object({ accountId: z.string().min(1).nullable() })
          .nullish(),
      })
      .nullish(),
  })
  .nullish();

const otherReadings = z.array(z.object({ rateLimits: limitReading })).nullish();

const rateLimits = z.object({
  rateLimits: z.object({
    ...{ claude: limitReading, codex: limitReading },
    // The accounts that Orca does not use now. Their numbers are often older.
    ...{ inactiveClaudeAccounts: otherReadings },
    ...{ inactiveCodexAccounts: otherReadings },
  }),
});

function quotaOf(
  provider: Provider,
  reading: z.infer<typeof limitReading>,
): Omit<Quota, "orchestrator">[] {
  const account = reading?.usageMetadata?.readingAccount;
  if (!reading || !account) return [];
  const { session, weekly, monthly, updatedAt } = reading;
  const windows = (
    [
      ["session", session],
      ["week", weekly],
      ["month", monthly],
    ] as const
  ).flatMap(([kind, window]) =>
    window
      ? {
          kind,
          used: Math.max(0, window.usedPercent),
          resetsAt: window.resetsAt
            ? new Date(window.resetsAt).toISOString()
            : undefined,
        }
      : [],
  );
  if (!windows.length) return [];
  return [
    {
      ...{ provider, account: account.accountId ?? system },
      at: new Date(updatedAt).toISOString(),
      windows,
    },
  ];
}

// The provider's own sign-in, outside the accounts that Orca manages.
const system = "system";

const named = (name: string | null | undefined, email: string) =>
  name && name !== email ? `${name} (${email})` : email;

export function describeAccounts(state: z.infer<typeof accountState>) {
  const active = state.activeAccountId ?? system;
  const managed = state.accounts.map((a) => ({
    id: a.id,
    name: named(a.displayName, a.email),
    usable: !a.needsSignIn,
    owner: a.organizationName || a.workspaceLabel || a.id.slice(0, 8),
  }));
  // One email can hold several subscriptions.
  const accounts = managed.map(({ owner, ...a }) => ({
    ...a,
    name:
      managed.filter((b) => b.name === a.name).length > 1
        ? `${a.name} · ${owner}`
        : a.name,
  }));
  const codex = state.systemDefault;
  const email = codex ? codex.email : state.systemDefaultEmail;
  const signedIn = codex
    ? codex.authKind !== "none"
    : active === system
      ? !state.systemDefaultNeedsSignIn
      : !!email;
  // Nobody can choose a sign-in that does not exist, unless Orca uses it now.
  if (signedIn || active === system)
    accounts.unshift({
      id: system,
      name: email ? `System default (${email})` : "System default",
      usable: signedIn,
    });
  return { active, accounts };
}

// The use of each account, in the answer of `orca account list`.
export function quotasIn(answer: unknown) {
  const { claude, codex, inactiveClaudeAccounts, inactiveCodexAccounts } =
    rateLimits.parse(answer).rateLimits;
  const of = (
    provider: Provider,
    active: typeof claude,
    others: typeof inactiveClaudeAccounts,
  ) =>
    [active, ...(others ?? []).map((o) => o.rateLimits)].flatMap((reading) =>
      quotaOf(provider, reading),
    );
  return [
    ...of("claude", claude, inactiveClaudeAccounts),
    ...of("codex", codex, inactiveCodexAccounts),
  ];
}
