// Which account pays for the work: the default of a project, and the one that takes the place of
// another on a computer.
import { z } from "zod";
import { changeLine } from "../../shared/allowed.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { toolsOn } from "../../shared/schema/computers.ts";
import { accountRef, type AccountRef } from "../../shared/schema/quotas.ts";
import {
  orchestratorId,
  orchestratorNames,
  provider,
  toolRef,
} from "../../shared/schema/tools.ts";
import { computerId } from "../../shared/places.ts";
import { toolName } from "../../shared/tool-names.ts";
import { canUse, isOfThisMac } from "../accounts-there.ts";
import { define, defineShared, type Action } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { readAccounts } from "../launch-accounts.ts";
import { errorIn } from "../route.ts";
import { lookAgain, seenOf } from "../setup/again.ts";
import { accountNames } from "../setup/bot-fields.ts";
import { none } from "../setup/setting.ts";
import { named } from "./common.ts";
import { madeDraft, wrong } from "./doing.ts";

const isNone = (word: string) => word.toLowerCase() === none;

const defaultOf = toolRef.extend({ sourceId: resourceId });

const first = define({
  ...{ name: "account-default", command: "account", needsCode: true },
  ...{ path: "/api/accounts", values: ["tool", "provider", "account"] },
  about:
    "Chooses the account of this project for a tool, such as paseo codex work. none removes the choice.",
  input: z.strictObject({ tool: orchestratorId, provider, account: text }),
  async draft(ducky, { name, sourceId }, { account, provider, tool }) {
    const ref = { orchestrator: tool, provider };
    const names = await accountNames(ducky, { ...ref, account: "" });
    const all = Object.entries(names).map(([id, name]) => ({ id, name }));
    const wanted = isNone(account) ? null : named(all, account, "account").id;
    const before = ducky.projects.preferredAccount(sourceId, ref);
    const label = (id?: string | null) => (id ? (names[id] ?? id) : none);
    const line = changeLine(
      `Account for ${toolName(ref)} in ${orchestratorNames[tool]}`,
      ...([label(before), label(wanted)] as const),
    );
    return madeDraft("/api/accounts", {
      request: { ...ref, sourceId, account: wanted },
      title: `Changes the account of ${name}.`,
      lines: [line, "The next agents use it. Each bot keeps its own account."],
      seen: seenOf({ ...ref, sourceId }, before, wanted ?? undefined),
      ...{ target: `account ${sourceId} ${tool} ${provider}`, done: line },
    });
  },
  happened: lookAgain(defaultOf, ({ projects }, { sourceId, ...ref }) =>
    projects.preferredAccount(sourceId, ref),
  ),
});

const placeOf = accountRef.extend({ computer: computerId });

const inUse = (
  { standIns }: Context,
  {
    computer,
    ref,
  }: { computer: z.infer<typeof placeOf>["computer"]; ref: AccountRef },
) => standIns.get({ ...ref, computer })?.other;

// The accounts that the page lists for this computer: those of the bots, and those with another
// one already.
async function accountsFor(
  ducky: Context,
  computer: { id: z.infer<typeof placeOf>["computer"] } & Parameters<
    typeof toolsOn
  >[0],
) {
  const refs = [
    ...ducky.bots
      .list()
      .filter((b) => !b.deleted)
      .map((b) => b.settings),
    ...ducky.standIns.list(computer.id),
  ].flatMap(({ account, orchestrator, provider }) =>
    isOfThisMac(account) && toolsOn(computer).includes(orchestrator)
      ? [{ orchestrator, provider, account }]
      : [],
  );
  const each = new Map(refs.map((ref) => [JSON.stringify(ref), ref]));
  return Promise.all(
    [...each.values()].map(async (ref) => {
      const names = await accountNames(ducky, ref);
      return { ref, id: ref.account, name: names[ref.account] ?? ref.account };
    }),
  );
}

const allow = defineShared({
  ...{ name: "account-allow", command: "account", needsCode: true },
  ...{ place: "ducky", path: "/api/stand-ins" },
  about:
    "Lets another account of a computer take the place of one that it does not have. none removes the choice.",
  values: ["computer", "account", "other"],
  input: z.strictObject({
    ...{ computer: text, account: text, other: text },
    // Only when several tools have an account with this name.
    ...{ tool: orchestratorId.optional(), provider: provider.optional() },
  }),
  async draft(ducky, _, { account, computer, other, provider, tool }) {
    const { services } = ducky;
    const there = named(
      services.computers?.saved() ?? [],
      ...([computer, "computer"] as const),
    );
    const all = (await accountsFor(ducky, there)).filter(
      ({ ref }) =>
        (!tool || ref.orchestrator === tool) &&
        (!provider || ref.provider === provider),
    );
    const is = (value: string) => value.toLowerCase() === account.toLowerCase();
    const found = all.filter(({ id, name }) => is(id) || is(name));
    if (found.length > 1)
      throw wrong(
        `Several tools have this account, so add --tool, or the provider with --stdin: ${found.map(({ ref }) => `${ref.orchestrator} ${ref.provider}`).join(", ")}.`,
      );
    const { ref, name } = found[0] ?? named(all, account, "account");
    const key = { ...ref, computer: there.id };
    const orchestrator = services.orchestrators.find(
      (o) => o.id === ref.orchestrator,
    );
    const answer =
      orchestrator &&
      (await readAccounts(
        services.tools,
        ...([orchestrator, ref.provider, there.id] as const),
      ));
    const listed = Array.isArray(answer) ? answer.filter(canUse) : [];
    const removes = isNone(other);
    if (!removes && !Array.isArray(answer))
      throw wrong(
        (answer && errorIn(answer)) ??
          `Ducky could not read the accounts on ${there.name}.`,
      );
    const wanted = removes ? undefined : named(listed, other, "account").id;
    const label = (id?: string) =>
      id ? (listed.find((a) => a.id === id)?.name ?? id) : none;
    const before = inUse(ducky, { computer: there.id, ref });
    const line = changeLine(
      `In place of ${name} for ${toolName(ref)} on ${there.name}`,
      ...([label(before), label(wanted)] as const),
    );
    return madeDraft("/api/stand-ins", {
      request: { ...key, other: wanted ?? null },
      title: `Changes which account pays for the work on ${there.name}.`,
      lines: [line],
      seen: seenOf(key, before, wanted),
      ...{ target: "stand-in " + JSON.stringify(key), done: line },
    });
  },
  happened: lookAgain(placeOf, (ducky, { computer, ...ref }) =>
    inUse(ducky, { computer, ref }),
  ),
});

export const accountActions: Action[] = [first, allow];
