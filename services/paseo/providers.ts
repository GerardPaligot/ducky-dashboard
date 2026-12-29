import { z } from "zod";
import { byKey } from "../../server/sources/cache.ts";
import { type QuotaWindow } from "../../shared/schema/quotas.ts";
import {
  provider as knownProvider,
  type Provider,
} from "../../shared/schema/tools.ts";

const providerList = z.array(
  z.object({
    provider: z.string(),
    label: z.string(),
    status: z.string(),
    enabled: z.string(),
  }),
);

// The reports of the other providers can have any shape.
const usageList = z.array(z.looseObject({ sourceId: z.string() }));

const usageReport = z.object({
  id: z.string().min(1),
  sourceId: knownProvider,
  fetchedAt: z.string(),
  // When Paseo last got the numbers that it shows.
  successfulAt: z.string().nullish(),
  report: z.object({
    windows: z
      .array(
        z.object({
          id: z.string(),
          usedPct: z.number().nullish(),
          resetsAt: z.string().nullish(),
        }),
      )
      .nullish(),
  }),
});

// By their ID. The other ones are about one model, or something that Ducky does not know.
const windowKinds = new Map<string, QuotaWindow["kind"]>([
  ["five_hour", "session"],
  ["weekly", "week"],
  ["extra_usage_monthly", "month"],
  ["individual_limit", "month"],
]);

// The first line of a diagnostic names the tool that a provider is based on.
const baseNames = new Map<string, Provider>([
  ["Claude Code", "claude"],
  ["Codex", "codex"],
]);

// The providers of Paseo, the tool that each one is based on, and the use of its account.
export function createProviders(run: (args: string[]) => Promise<unknown>) {
  // Null for a provider based on another tool.
  const bases = new Map<string, Provider | null>();
  // The folder of the settings of each provider. Only Claude Code says it.
  const homes = new Map<string, string | undefined>();

  // The organization of the account of each provider. Only Claude Code says it.
  const organizations = new Map<string, string | undefined>();

  async function diagnose(id: string, label?: string) {
    const { diagnostic } = z
      .object({ provider: z.literal(id), diagnostic: z.string().min(1) })
      .parse(await run(["provider", "diagnostic", id, "--json"]));
    const [name, detail = ""] = diagnostic.split("\n");
    const base = baseNames.get(name) ?? null;
    // Paseo puts the label there when it could not run the diagnostic.
    if (!base && name === (label ?? name) && /^ *Error:/.test(detail))
      throw Error();
    bases.set(id, base);
    homes.set(id, /"configDirectory":\s*"([^"\\]+)"/.exec(diagnostic)?.[1]);
    organizations.set(id, /"orgId":\s*"([^"]+)"/.exec(diagnostic)?.[1]);
    return {
      base,
      signedOut: /"loggedIn":\s*false/.test(diagnostic),
      unread: undefined,
    };
  }

  // An old agent can name a provider that is gone. Do not ask at every refresh.
  const lookUp = byKey(
    (id) =>
      diagnose(id).then(
        ({ base }) => base,
        () => null,
      ),
    60,
  );
  async function baseOf(id: string) {
    const known = knownProvider.safeParse(id).data ?? bases.get(id);
    return known === undefined ? lookUp(id) : known;
  }

  // The providers that Ducky can use, once it knows who is signed in there. A diagnostic
  // opens a login shell, which can leave a process behind. So this asks again only when
  // Paseo reports about other accounts, or after a day. Each launch asks too.
  const signedIn = byKey(
    async (_reports) => {
      const rows = providerList
        .parse(await run(["provider", "ls", "--json"]))
        .filter(
          ({ enabled, provider, status }) =>
            enabled === "Enabled" &&
            !["unavailable", "error"].includes(status) &&
            bases.get(provider) !== null,
        );
      const answers = await Promise.all(
        rows.map(
          ({ provider, label }) =>
            // Codex says nothing about its account.
            provider === "codex" ||
            diagnose(provider, label).then(
              () => true,
              () => false,
            ),
        ),
      );
      return {
        ids: rows.map((row) => row.provider),
        // One that did not answer can have the account of any report.
        unread: answers.includes(false),
      };
    },
    ({ unread }) => (unread ? 3600 : 86_400),
  );

  async function quotas() {
    const reports = usageList
      .parse(await run(["usage", "--json"]))
      .filter((r) => knownProvider.safeParse(r.sourceId).success)
      .map((r) => usageReport.parse(r));
    if (!reports.length) return [];
    const { ids, unread } = await signedIn(
      reports
        .map((r) => r.id)
        .sort()
        .join(" "),
    );
    const about = (provider: Provider) =>
      reports.filter((r) => r.sourceId === provider);
    const found = ids.map((id) => ({
      ...{ id, organization: organizations.get(id) },
      base: knownProvider.safeParse(id).data ?? bases.get(id),
    }));
    return found.flatMap(({ base, id, organization }) => {
      if (!base) return [];
      const [report, ...others] =
        base === "claude"
          ? // Its ID is `claude:<account>.<organization>`.
            about(base).filter(
              (r) => organization && r.id.endsWith("." + organization),
            )
          : // Codex does not say its account, so this is only sure when there is one login.
            !unread && found.every((f) => f.base !== base || f.id === base)
            ? about(base)
            : [];
      if (!report || others.length) return [];
      const windows = (report.report.windows ?? []).flatMap((w) => {
        const kind = windowKinds.get(w.id);
        return kind && typeof w.usedPct === "number"
          ? {
              ...{ kind, used: Math.max(0, w.usedPct) },
              resetsAt: w.resetsAt
                ? new Date(w.resetsAt).toISOString()
                : undefined,
            }
          : [];
      });
      const at = new Date(report.successfulAt ?? report.fetchedAt);
      return windows.length
        ? [{ provider: base, account: id, at: at.toISOString(), windows }]
        : [];
    });
  }

  // Each diagnostic can leave a process behind, so one that answered is never asked
  // again, and one that failed only after an hour.
  const asked = byKey(
    (id) =>
      diagnose(id).then(
        () => true,
        () => false,
      ),
    (answered) => (answered ? Infinity : 3600),
  );
  // Where a provider keeps its conversations. Undefined when nobody knows it.
  async function placeOf(id: string) {
    // It says nothing about its folder.
    if (id === "codex") return { provider: id, home: undefined } as const;
    // Something else can have asked it.
    if (!homes.has(id)) await asked(id);
    const provider = bases.get(id);
    return provider ? { provider, home: homes.get(id) } : undefined;
  }

  async function accounts(provider: Provider) {
    const rows = providerList
      .parse(await run(["provider", "ls", "--json"]))
      .filter(
        (row) =>
          row.enabled === "Enabled" &&
          (row.provider === provider ||
            !knownProvider.safeParse(row.provider).success),
      );
    const found = await Promise.all(
      rows.map(async (row) => ({
        row,
        ...(await diagnose(row.provider, row.label).catch(() => ({
          // It may be an account of this provider, unless Ducky knows better.
          base: bases.has(row.provider) ? bases.get(row.provider) : provider,
          signedOut: false,
          unread: true,
        }))),
      })),
    );
    const accounts = found
      .filter(({ base }) => base === provider)
      .map(({ row, signedOut, unread }) => ({
        id: row.provider,
        name: row.label,
        usable:
          !unread &&
          !signedOut &&
          !["unavailable", "error"].includes(row.status),
        unread,
      }));
    if (accounts.length && accounts.every((a) => a.unread)) throw Error();
    return accounts;
  }

  return { accounts, baseOf, placeOf, quotas };
}
