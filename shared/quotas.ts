import {
  type AccountRef,
  type Quota,
  type QuotaLimit,
  type Quotas,
  type QuotaWindow,
} from "./schema/quotas.ts";
import { orchestratorNames, providerNames } from "./schema/tools.ts";

// What applies until the owner changes it.
export const firstQuotaLimit = 90;

export const windowNames: Record<QuotaWindow["kind"], string> = {
  session: "Session",
  week: "Week",
  month: "Month",
};

const hour = 3_600_000;

// How long each one lasts at most.
const lengths: Record<QuotaWindow["kind"], number> = {
  session: 5 * hour,
  week: 7 * 24 * hour,
  month: 31 * 24 * hour,
};

// Identifies an account in one tool.
export const accountKey = ({ orchestrator, provider, account }: AccountRef) =>
  [orchestrator, provider, account].join("/");

export const sameAccount = (a: AccountRef, b: AccountRef) =>
  accountKey(a) === accountKey(b);

// Undefined when its tool never said it.
export const quotaOf = (
  quotas: Quotas | undefined,
  ref: AccountRef,
): Quota | undefined => quotas?.accounts.find((a) => sameAccount(a, ref));

// The window that holds back the starts of Ducky, if any. With several, the one that
// starts again last. An old number counts until its reset, because the use never goes
// down before it. After the reset it says nothing, so the work goes on, also when the
// tool is silent since.
export function overQuota(
  quota: Quota | undefined,
  limit: QuotaLimit,
  now = Date.now(),
): QuotaWindow | undefined {
  if (!quota || limit === "none") return;
  // Without a reset, an account must not wait forever for a tool that is silent.
  const resetOf = ({ kind, resetsAt }: QuotaWindow) =>
    Date.parse(resetsAt ?? quota.at) + (resetsAt ? 0 : lengths[kind]);
  return quota.windows
    .filter((w) => w.used >= limit && resetOf(w) > now)
    .sort((a, b) => resetOf(b) - resetOf(a))
    .at(0);
}

// Why a start waits. Never the name of the account, which can be an email address, and no
// time, because the page shows the reset in the zone of the reader.
export const quotaNote = (
  { orchestrator, provider }: AccountRef,
  { kind, used }: QuotaWindow,
) =>
  `The ${providerNames[provider]} account in ${orchestratorNames[orchestrator]} ` +
  // Never more than it is, or 89.6 would look like the limit.
  `used ${Math.floor(used)}% of its limit for the ${windowNames[kind].toLowerCase()}.`;
