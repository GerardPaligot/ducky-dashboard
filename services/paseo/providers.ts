import { z } from "zod";
import { ownerOf } from "../../server/account-owner.ts";
import { type FoundTool } from "../../server/orchestrators/tools.ts";
import { byKey } from "../../server/sources/cache.ts";
import { type QuotaWindow } from "../../shared/schema/quotas.ts";
import { type Provider } from "../../shared/schema/tools.ts";

const providerList = z.array(
  z.object({
    provider: z.string(),
    label: z.string(),
    status: z.string(),
    enabled: z.string(),
  }),
);

const isOn = ({ enabled, status }: z.infer<typeof providerList>[number]) =>
  enabled === "Enabled" && !["unavailable", "error"].includes(status);

// Another text would make every number of the answer fail.
const time = z.string().refine((text) => !Number.isNaN(Date.parse(text)));

// The report of a provider that Ducky does not know can have any shape.
const usageList = z.array(z.unknown());

const usageReport = z.object({
  id: z.string().min(1),
  sourceId: z.string(),
  fetchedAt: time,
  // When Paseo last got the numbers that it shows.
  successfulAt: time.nullish(),
  report: z.object({
    windows: z
      .array(
        z.object({
          id: z.string(),
          label: z.string().optional(),
          usedPct: z.number().nullish(),
          resetsAt: time.nullish(),
        }),
      )
      .nullish(),
  }),
});

// By their ID. The other ones are about some models, or something that Ducky does not know.
const windowKinds = new Map<string, QuotaWindow["kind"]>([
  ["five_hour", "session"],
  ["weekly", "week"],
  ["extra_usage_monthly", "month"],
  ["individual_limit", "month"],
]);

// The models that a window is about, when it is not about the whole account.
function groupOf({ id, label }: { id: string; label?: string }) {
  const [, model] = /^weekly_model_(.+)$/.exec(id) ?? [];
  if (model)
    return {
      name: label?.replace(/^Weekly · /, "") || model,
      kind: "week" as const,
    };
  const [, limit, window] = /^limit:(.+):(weekly|five_hour)$/.exec(id) ?? [];
  const kind = windowKinds.get(window);
  return kind && { name: label?.replace(/ · [^·]*$/, "") || limit, kind };
}

// The first line of a diagnostic names the tool that a provider is based on. It is the label
// of its provider, except for these.
const baseNames = new Map<string, Provider>([
  ["Claude Code", "claude"],
  ["Codex", "codex"],
]);

// They are a tool of their own, so nobody has to ask what they are based on.
const ownBases = new Set(baseNames.values());

// The providers of Paseo, the tool that each one is based on, and the use of its account.
export function createProviders(run: (args: string[]) => Promise<unknown>) {
  // The tool of each provider that answered. One based on nothing else is its own tool.
  const bases = new Map<string, Provider>();
  // The folder of the settings of each provider. Only Claude Code says it.
  const homes = new Map<string, string | undefined>();

  // The organization of the account of each provider. Only Claude Code says it.
  const organizations = new Map<string, string | undefined>();

  let last: z.infer<typeof providerList> = [];
  const listed = async () =>
    (last = providerList.parse(await run(["provider", "ls", "--json"])));

  // `rows` is the list that the caller just read. Without it, one more command tells about a
  // label that the last list does not have.
  async function diagnose(
    id: string,
    label?: string,
    rows?: z.infer<typeof providerList>,
  ) {
    const { diagnostic } = z
      .object({ provider: z.literal(id), diagnostic: z.string().min(1) })
      .parse(await run(["provider", "diagnostic", id, "--json"]));
    const [name, detail = ""] = diagnostic.split("\n");
    const known = baseNames.get(name);
    // Paseo puts the label there when it could not run the diagnostic.
    if (!known && name === (label ?? name) && /^ *Error:/.test(detail))
      throw Error();
    const labelled = (list: typeof last) =>
      list.find((row) => row.label === name)?.provider;
    const base =
      known ??
      labelled(rows ?? last) ??
      (rows ? undefined : labelled(await listed())) ??
      id;
    bases.set(id, base);
    homes.set(id, /"configDirectory":\s*"([^"\\]+)"/.exec(diagnostic)?.[1]);
    const organization = /"orgId":\s*"([^"]+)"/.exec(diagnostic)?.[1];
    organizations.set(id, organization);
    const email = /"email":\s*"([^"]+)"/.exec(diagnostic)?.[1];
    return {
      base,
      owner: ownerOf(base, email, organization),
      signedOut: /"loggedIn":\s*false/.test(diagnostic),
      unread: undefined,
    };
  }

  // An old agent can name a provider that is gone. Do not ask at every refresh.
  const lookUp = byKey(
    (id) =>
      diagnose(id).then(
        ({ base }) => base,
        () => undefined,
      ),
    60,
  );
  const knownBase = (id: string) => (ownBases.has(id) ? id : bases.get(id));
  // Undefined when nobody could say it.
  const baseOf = async (id: string) => knownBase(id) ?? lookUp(id);

  // The providers that Ducky can use, once it knows who is signed in there. A diagnostic
  // opens a login shell, which can leave a process behind. So this asks again only when
  // Paseo reports about other accounts, or after a day. Each launch asks too.
  const signedIn = byKey(
    async (_reports) => {
      const all = await listed();
      const rows = all.filter(isOn);
      const answers = await Promise.all(
        rows.map(
          ({ provider, label }) =>
            // The other tools say nothing about their account.
            (knownBase(provider) ?? "claude") !== "claude" ||
            diagnose(provider, label, all).then(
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
    const answers = usageList
      .parse(await run(["usage", "--json"]))
      .map((report) => usageReport.safeParse(report));
    const reports = answers.flatMap(({ data }) => data ?? []);
    // One of another shape says nothing about the others, whose accounts keep their number.
    if (!reports.length && answers.length)
      throw Error("Paseo gave no usage that Ducky can read");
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
      base: knownBase(id),
    }));
    return found.flatMap(({ base, id, organization }) => {
      if (!base) return [];
      const [report, ...others] =
        base === "claude"
          ? // Its ID is `claude:<account>.<organization>`.
            about(base).filter(
              (r) => organization && r.id.endsWith("." + organization),
            )
          : // The others do not say their account, so this is only sure with one login.
            !unread && found.every((f) => f.base !== base || f.id === base)
            ? about(base)
            : [];
      if (!report || others.length) return [];
      const windows: QuotaWindow[] = [];
      const groups = new Map<string, QuotaWindow[]>();
      for (const w of report.report.windows ?? []) {
        const group = groupOf(w);
        const kind = group ? group.kind : windowKinds.get(w.id);
        if (!kind || typeof w.usedPct !== "number") continue;
        const window = {
          ...{ kind, used: Math.max(0, w.usedPct) },
          resetsAt: w.resetsAt ? new Date(w.resetsAt).toISOString() : undefined,
        };
        if (!group) windows.push(window);
        else
          groups.set(group.name, [...(groups.get(group.name) ?? []), window]);
      }
      const at = new Date(report.successfulAt ?? report.fetchedAt);
      if (!windows.length && !groups.size) return [];
      return [
        {
          ...{ provider: base, account: id, at: at.toISOString(), windows },
          ...(groups.size && {
            groups: [...groups].map(([name, windows]) => ({ name, windows })),
          }),
        },
      ];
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
    const all = await listed();
    const rows = all.filter(
      (row) =>
        row.enabled === "Enabled" &&
        (row.provider === provider || !ownBases.has(row.provider)) &&
        // Ducky knows already that this one is an account of another tool.
        (bases.get(row.provider) ?? provider) === provider,
    );
    const found = await Promise.all(
      rows.map(async (row) => ({
        row,
        ...(await diagnose(row.provider, row.label, all).catch(() => ({
          // It may be an account of this provider, unless Ducky knows better.
          base: bases.get(row.provider) ?? provider,
          owner: undefined,
          signedOut: false,
          unread: true,
        }))),
      })),
    );
    const accounts = found
      .filter(({ base }) => base === provider)
      .map(({ owner, row, signedOut, unread }) => ({
        id: row.provider,
        name: row.label,
        usable:
          !unread &&
          !signedOut &&
          !["unavailable", "error"].includes(row.status),
        unread,
        ...(owner && { owner }),
      }));
    if (accounts.length && accounts.every((a) => a.unread)) throw Error();
    return accounts;
  }

  // Each account belongs to the tool that it is based on, so two of them are one tool.
  async function tools(): Promise<FoundTool[]> {
    const rows = await listed();
    const found = new Map<Provider, FoundTool>();
    const answers = await Promise.all(
      rows.filter(isOn).map(async ({ label, provider }) => {
        if (!knownBase(provider)) await asked(provider);
        return { base: knownBase(provider), label, provider };
      }),
    );
    for (const { base, label, provider } of answers)
      if (base)
        found.set(base, {
          id: base,
          name: rows.find((row) => row.provider === base)?.label ?? label,
        });
      else if (!found.has(provider))
        found.set(provider, { id: provider, name: label, unread: true });
    return [...found.values()];
  }

  return { accounts, baseOf, placeOf, quotas, tools };
}
