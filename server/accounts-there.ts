import { computerOf, type ComputerId, idOf } from "../shared/places.ts";
import { type Account, type ThereState } from "../shared/schema/accounts.ts";
import { type AccountRef } from "../shared/schema/quotas.ts";
import { type SetupAnswer } from "../shared/schema/stand-ins.ts";
import {
  orchestratorNames,
  type Provider,
  type ToolRef,
} from "../shared/schema/tools.ts";
import { toolName } from "../shared/tool-names.ts";
import { nameIn, notSetUp } from "./elsewhere.ts";
import {
  readAccounts,
  usualThere,
  validateModel,
  type ReadAccounts,
} from "./launch-accounts.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { type KnownAccount } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";
import { byKey } from "./sources/cache.ts";
import { type StandIn } from "./storage/stand-ins.ts";

// Which account an agent uses on another computer. A bot has an account of this Mac, whose ID
// is another one there. Nothing else decides it.

type Good = "same" | "allowed" | "usual";
type Bad = Exclude<ThereState, Good>;

export type Found =
  | { state: Good; account: KnownAccount }
  // Never `noTool`, which `accountThere` says.
  | { state: Exclude<Bad, "noTool"> };

export type FoundThere =
  { state: Good; account: KnownAccount } | { state: Bad; problem: string };

// Whose an account is stays in the server.
export const shown = (accounts: KnownAccount[]): Account[] =>
  accounts.map(({ owner: _, ...account }) => account);

export const canUse = (account: Account | undefined) =>
  !!account?.usable && !account.unread;

// A saved row counts only for the two people that the owner saw.
export const stillAllowed = (
  mine: KnownAccount,
  there: KnownAccount[],
  standIn: Pick<StandIn, "owner" | "other" | "otherOwner"> | undefined,
) => {
  const other = there.find((a) => a.id === standIn?.other);
  return standIn?.owner === mine.owner && standIn?.otherOwner === other?.owner
    ? other
    : undefined;
};

export function findThere(
  mine: KnownAccount,
  there: KnownAccount[],
  standIn?: Pick<StandIn, "owner" | "other" | "otherOwner">,
): Found {
  if (mine.unlisted) {
    const id = usualThere(there);
    const usual = there.find((a) => a.id === id);
    if (usual && canUse(usual)) return { state: "usual", account: usual };
    if (usual) return { state: usual.unread ? "unread" : "signedOut" };
    return { state: "missing" };
  }
  const own = mine.owner ? there.filter((a) => a.owner === mine.owner) : [];
  const ready = own.filter(canUse);
  const same = ready.find((a) => a.usual) ?? ready[0];
  if (same) return { state: "same", account: same };
  // It can be the right one.
  if (there.some((a) => a.unread)) return { state: "unread" };
  const other = stillAllowed(mine, there, standIn);
  if (other && canUse(other)) return { state: "allowed", account: other };
  return { state: own.length ? "signedOut" : "missing" };
}

// How the lists of accounts and models are read. A start asks each time, and a page can share them.
export interface Reads {
  // Null when this Mac could not be read.
  here(
    orchestrator: ToolReads,
    provider: Provider,
  ): Promise<KnownAccount[] | null>;
  there(
    orchestrator: ToolReads,
    provider: Provider,
    computer: ComputerId,
  ): ReturnType<ReadAccounts>;
  models(
    orchestrator: ToolReads,
    ...asked: Parameters<ToolReads["models"]>
  ): ReturnType<ToolReads["models"]>;
}

export const readsOf = ({ tools }: Pick<Services, "tools">): Reads => ({
  here: (orchestrator, provider) =>
    orchestrator.accounts(provider).catch(() => null),
  there: (orchestrator, provider, computer) =>
    readAccounts(tools, orchestrator, provider, computer),
  models: (orchestrator, ...asked) => orchestrator.models(...asked),
});

type Keep = <T>(key: string, read: () => Promise<T>) => Promise<T>;

// The same reads, each one kept by `keep`.
export function keptReads(
  services: Pick<Services, "tools">,
  keep: Keep,
): Reads {
  const reads = readsOf(services);
  return {
    here: (...asked) =>
      keep(JSON.stringify([asked[0].id, asked[1]]), () => reads.here(...asked)),
    there: (...asked) =>
      keep(JSON.stringify([asked[0].id, ...asked.slice(1)]), () =>
        reads.there(...asked),
      ),
    models: (...asked) =>
      keep(JSON.stringify(["models", asked[0].id, ...asked.slice(1)]), () =>
        reads.models(...asked),
      ),
  };
}

const kept = new WeakMap<object, Reads>();

// For the lines of a page, which ask about many bots at once. A start never uses it.
export function sharedReads(services: Pick<Services, "tools">): Reads {
  const known = kept.get(services);
  if (known) return known;
  const loads = new Map<string, () => Promise<unknown>>();
  const shared = byKey((key) => loads.get(key)!(), 15);
  const reads = keptReads(
    services,
    <T>(key: string, read: () => Promise<T>) => {
      loads.set(key, read);
      return shared(key) as Promise<T>;
    },
  );
  kept.set(services, reads);
  return reads;
}

type Asked = Pick<Services, "computers" | "orchestrators" | "standIns"> &
  Pick<Services, "tools">;

type How = {
  // The name of the bot, for the reason.
  bot?: string;
  reads?: Reads;
};

const find = ({ orchestrators }: Asked, { orchestrator }: ToolRef) =>
  orchestrators.find((o) => o.id === orchestrator)!;

const unreadIn = (tool: string, where: string): FoundThere => ({
  state: "unread",
  problem: `Ducky could not read the ${tool} accounts ${where}. Nothing was started.`,
});

// What a list that could not be read there says.
const failedThere = (
  { status, body }: Exclude<Awaited<ReturnType<ReadAccounts>>, KnownAccount[]>,
  tool: string,
  name: string,
): FoundThere =>
  status === 409
    ? { state: "noTool", problem: body.error }
    : unreadIn(tool, "on " + name);

// The one there for an account of this Mac. It never gives another one in silence.
export async function accountThere(
  services: Asked,
  { orchestrator, provider }: ToolRef,
  account: string,
  computer: ComputerId,
  { bot, reads = readsOf(services) }: How = {},
): Promise<FoundThere> {
  const ref = { orchestrator, provider };
  const tool = toolName(ref);
  const of = bot ? ` of ${bot}` : "";
  const name = nameIn(services, computer);
  const asked = find(services, ref);
  const [here, there] = await Promise.all([
    reads.here(asked, provider),
    reads.there(asked, provider, computer),
  ]);
  // Without its tool, the account of this Mac does not matter.
  if (!Array.isArray(there) && there.status === 409)
    return failedThere(there, tool, name);
  const mine = here?.find((a) => a.id === account);
  if (!here || mine?.unread) return unreadIn(tool, "of this Mac");
  if (!mine)
    return {
      state: "missing",
      problem: `The ${tool} account${of} is not on this Mac any more. Choose another one.`,
    };
  if (!Array.isArray(there)) return failedThere(there, tool, name);
  const found = findThere(
    ...([mine, there] as const),
    services.standIns?.get({ ...ref, computer, account }),
  );
  if ("account" in found) return found;
  if (found.state === "unread") return unreadIn(tool, "on " + name);
  // A sign-in there would change nothing.
  if (!mine.owner && !mine.unlisted)
    return {
      state: found.state,
      problem: `${orchestratorNames[orchestrator]} does not say whose the ${tool} account${of} is, so Ducky cannot find it on ${name}. Allow one in Settings, under Computers.`,
    };
  const what =
    found.state === "missing"
      ? `is not on ${name}`
      : `is signed out on ${name}`;
  return {
    state: found.state,
    problem: `The ${tool} account${of} ${what}. Sign in to it there, or allow another one in Settings, under Computers.`,
  };
}

// The one that its computer uses itself, or one that the owner chose there.
async function ownThere(
  services: Asked,
  ref: ToolRef,
  account: string | undefined,
  computer: ComputerId,
  { reads = readsOf(services) }: How,
): Promise<FoundThere> {
  const tool = toolName(ref);
  const { provider } = ref;
  const there = await reads.there(find(services, ref), provider, computer);
  if (!Array.isArray(there))
    return failedThere(there, tool, nameIn(services, computer));
  const id = account ? idOf(account) : usualThere(there, provider);
  const found = there.find((a) => a.id === id);
  if (found && canUse(found)) return { state: "usual", account: found };
  if (found?.unread)
    return {
      state: "unread",
      problem: `${orchestratorNames[ref.orchestrator]} could not check this ${tool} account. Try again.`,
    };
  return {
    state: found ? "signedOut" : "missing",
    problem: `Choose a ${tool} account that is signed in.`,
  };
}

// Whether a bot gave this account. An older version stored `active` for a start there.
export const isOfThisMac = (account: string | undefined): account is string =>
  !!account && account !== "active" && !computerOf(account);

// For any account that a start can have.
export const anyThere = (
  services: Asked,
  ref: ToolRef,
  account: string | undefined,
  computer: ComputerId,
  how: How = {},
): Promise<FoundThere> =>
  isOfThisMac(account)
    ? accountThere(services, ref, account, computer, how)
    : ownThere(
        ...([services, ref] as const),
        account === "active" ? undefined : account,
        ...([computer, how] as const),
      );

// Whether a computer has what this setup of a bot needs, without a start.
export async function setupThere(
  services: Asked,
  settings: ToolRef &
    Partial<AccountRef> & { model?: string; reasoning?: string },
  computer: ComputerId,
  how: How = {},
): Promise<SetupAnswer> {
  const { account, orchestrator, provider } = settings;
  const unready = notSetUp(services, orchestrator, computer);
  if (unready) return { state: "noTool", problem: unready };
  if (services.computers?.link(computer)?.state().kind !== "ready")
    return { state: "away" };
  const ref = { orchestrator, provider };
  const found = await anyThere(services, ref, account, computer, how);
  if (!("account" in found)) return found;
  const { reads = readsOf(services) } = how;
  const asked = find(services, ref);
  const wrong = await validateModel(
    {
      id: orchestrator,
      models: (...about) => reads.models(asked, ...about),
    },
    { ...settings, computer },
    found.account.id,
  );
  return {
    ...{ state: found.state, name: found.account.name },
    problem: wrong?.body.error,
  };
}
