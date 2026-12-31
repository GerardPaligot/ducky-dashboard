import { z } from "zod";
import { ownerOf } from "../../server/account-owner.ts";
import { type KnownAccount } from "../../server/orchestrators/index.ts";
import { type Quota, type QuotaWindow } from "../../shared/schema/quotas.ts";
import { type Provider } from "../../shared/schema/tools.ts";

export const accountState = z.object({
  accounts: z.array(
    z.object({
      id: z.string().min(1),
      email: z.string(),
      displayName: z.string().nullish(),
      organizationName: z.string().nullish(),
      organizationUuid: z.string().nullish(),
      // The organization of Codex.
      providerAccountId: z.string().nullish(),
      workspaceLabel: z.string().nullish(),
      needsSignIn: z.boolean().optional(),
    }),
  ),
  activeAccountId: z.string().nullable(),
  // Claude Code.
  systemDefaultEmail: z.string().nullish(),
  systemDefaultOrganizationUuid: z.string().nullish(),
  systemDefaultNeedsSignIn: z.string().optional(),
  // Codex.
  systemDefault: z
    .object({
      authKind: z.string(),
      email: z.string().nullish(),
      providerAccountId: z.string().nullish(),
    })
    .optional(),
});

// Times are in milliseconds.
const limitWindow = z.object({
  usedPercent: z.number(),
  resetsAt: z.number().nullish(),
  windowMinutes: z.number().nullish(),
});

const limitReading = z
  .object({
    provider: z.string().min(1),
    session: limitWindow.nullish(),
    weekly: limitWindow.nullish(),
    monthly: limitWindow.nullish(),
    // The limits of each group of models.
    buckets: z.array(limitWindow.extend({ group: z.string() })).nullish(),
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
  // Such as the week of one model beside the one of the account.
  .catchall(z.unknown());

type Reading = z.infer<typeof limitReading>;

const minutes = new Map<number, QuotaWindow["kind"]>([
  [300, "session"],
  [10_080, "week"],
  [43_200, "month"],
]);

const windowOf = (
  kind: QuotaWindow["kind"],
  { resetsAt, usedPercent }: z.infer<typeof limitWindow>,
): QuotaWindow => ({
  kind,
  used: Math.max(0, usedPercent),
  resetsAt: resetsAt ? new Date(resetsAt).toISOString() : undefined,
});

function groupsOf(reading: Reading) {
  const groups = new Map<string, QuotaWindow[]>();
  const add = (name: string, window: QuotaWindow) =>
    groups.set(name, [...(groups.get(name) ?? []), window]);
  for (const [key, value] of Object.entries(reading)) {
    const [, model] = /^([a-z]+)Weekly$/.exec(key) ?? [];
    const { data } = limitWindow.safeParse(value);
    if (model && data)
      add(model[0].toUpperCase() + model.slice(1), windowOf("week", data));
  }
  for (const bucket of reading.buckets ?? []) {
    const kind = minutes.get(bucket.windowMinutes ?? 0);
    if (kind) add(bucket.group, windowOf(kind, bucket));
  }
  return [...groups].map(([name, windows]) => ({ name, windows }));
}

function quotaOf(reading: Reading): Omit<Quota, "orchestrator">[] {
  const account = reading.usageMetadata?.readingAccount;
  if (!account) return [];
  const { buckets, provider, session, weekly, monthly, updatedAt } = reading;
  // With limits by group, Orca can fill the ones of the account with those of one group. A
  // start with a model of another group would then wait for nothing.
  const repeats = ({ windowMinutes }: z.infer<typeof limitWindow>) =>
    !!windowMinutes && buckets?.some((b) => b.windowMinutes === windowMinutes);
  const windows = (
    [
      ["session", session],
      ["week", weekly],
      ["month", monthly],
    ] as const
  ).flatMap(([kind, window]) =>
    window && !repeats(window) ? windowOf(kind, window) : [],
  );
  const groups = groupsOf(reading);
  if (!windows.length && !groups.length) return [];
  return [
    {
      ...{ provider, account: account.accountId ?? system },
      at: new Date(updatedAt).toISOString(),
      windows,
      ...(groups.length && { groups }),
    },
  ];
}

// The provider's own sign-in, outside the accounts that Orca manages.
export const system = "system";

const named = (name: string | null | undefined, email: string) =>
  name && name !== email ? `${name} (${email})` : email;

export function describeAccounts(
  provider: Provider,
  state: z.infer<typeof accountState>,
) {
  const active = state.activeAccountId ?? system;
  const managed = state.accounts.map((a) => ({
    id: a.id,
    name: named(a.displayName, a.email),
    usable: !a.needsSignIn,
    owner: ownerOf(
      ...([provider, a.email] as const),
      a.organizationUuid ?? a.providerAccountId,
    ),
    group: a.organizationName || a.workspaceLabel || a.id.slice(0, 8),
  }));
  // One email can hold several subscriptions.
  const accounts: KnownAccount[] = managed.map(({ group, ...a }) => ({
    ...a,
    name:
      managed.filter((b) => b.name === a.name).length > 1
        ? `${a.name} · ${group}`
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
      owner: ownerOf(
        ...([provider, email] as const),
        codex ? codex.providerAccountId : state.systemDefaultOrganizationUuid,
      ),
    });
  return {
    active,
    accounts: accounts.map((a) => ({
      ...a,
      ...(a.id === active && { usual: true as const }),
    })),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

// The use of each account, in the answer of `orca account list`. It has one reading for each
// tool, and lists of the accounts that Orca does not use now, whose numbers are often older.
export function quotasIn(answer: unknown): Omit<Quota, "orchestrator">[] {
  const { rateLimits } = z
    .object({ rateLimits: z.record(z.string(), z.unknown()) })
    .parse(answer);
  const answers = Object.values(rateLimits)
    .flatMap((value) =>
      Array.isArray(value)
        ? value.flatMap((item) =>
            isObject(item) && item.rateLimits ? [item.rateLimits] : [],
          )
        : isObject(value) && value.provider
          ? [value]
          : [],
    )
    .map((reading) => limitReading.safeParse(reading));
  const readings = answers.flatMap(({ data }) => data ?? []);
  // One of another shape says nothing about the others, whose accounts keep their number.
  if (!readings.length && answers.length)
    throw Error("Orca gave no usage that Ducky can read");
  // A list can have the active account too.
  const found = new Map<string, Omit<Quota, "orchestrator">>();
  for (const quota of readings.flatMap(quotaOf)) {
    const key = quota.provider + " " + quota.account;
    if (!found.has(key)) found.set(key, quota);
  }
  return [...found.values()];
}
