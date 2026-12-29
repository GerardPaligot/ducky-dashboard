import {
  type AccountRef,
  type Quota,
  type QuotaLimit,
  type Quotas,
  type QuotaWindow,
} from "./schema/quotas.ts";
import { orchestratorNames } from "./schema/tools.ts";
import { toolName } from "./tool-names.ts";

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

// The words of a part, such as "claude" and "models" in "Claude and GPT models".
const wordsOf = (part: string) =>
  part
    .split(/[^a-z0-9]+/)
    .filter((w) => /^[a-z]{3,}$/.test(w) && !["model", "models"].includes(w));

// Whether a group of models has this one. The tools only give a name to a group, such as
// "Fable", and an ID to a model, such as "claude-fable-5-2".
export function isAbout(name: string, model: string) {
  const id = new Set(model.toLowerCase().split(/[^a-z0-9]+/));
  return name
    .toLowerCase()
    .split(/ and |[,&]/)
    .map(wordsOf)
    .some((words) => words.length > 0 && words.every((w) => id.has(w)));
}

// `group` is the name of its models. Absent for a limit of the whole account.
export type CountedWindow = QuotaWindow & { group?: string };

// The windows that count for a start with this model. Without one, its tool chooses the
// model, so each group can count.
export function windowsOf(quota: Quota, model?: string): CountedWindow[] {
  const { groups = [], windows } = quota;
  const about = model ? groups.filter((g) => isAbout(g.name, model)) : groups;
  // Beside limits of the account, the other groups are extra limits of other models. Alone,
  // nobody can tell which one counts.
  const counted = about.length || windows.length ? about : groups;
  return [
    ...windows,
    ...counted.flatMap(({ name, windows }) =>
      windows.map((w) => ({ ...w, group: name })),
    ),
  ];
}

// The window that holds back the starts of Ducky, if any. With several, the one that
// starts again last. An old number counts until its reset, because the use never goes
// down before it. After the reset it says nothing, so the work goes on, also when the
// tool is silent since.
export function overQuota(
  quota: Quota | undefined,
  limit: QuotaLimit,
  now = Date.now(),
  model?: string,
): CountedWindow | undefined {
  if (!quota || limit === "none") return;
  // Without a reset, an account must not wait forever for a tool that is silent.
  const resetOf = ({ kind, resetsAt }: QuotaWindow) =>
    Date.parse(resetsAt ?? quota.at) + (resetsAt ? 0 : lengths[kind]);
  return windowsOf(quota, model)
    .filter((w) => w.used >= limit && resetOf(w) > now)
    .sort((a, b) => resetOf(b) - resetOf(a))
    .at(0);
}

// Why a start waits. Never the name of the account, which can be an email address, and no
// time, because the page shows the reset in the zone of the reader.
export const quotaNote = (
  { orchestrator, provider }: AccountRef,
  { group, kind, used }: CountedWindow,
) =>
  `The ${toolName({ orchestrator, provider })} account in ${orchestratorNames[orchestrator]} ` +
  // Never more than it is, or 89.6 would look like the limit.
  `used ${Math.floor(used)}% of its limit for the ${windowNames[kind].toLowerCase()}${group ? ` (${group})` : ""}.`;
