import { toolOf } from "../../services/index.ts";
import { useQuery } from "@tanstack/react-query";
import { accountFor } from "../../shared/launch.ts";
import { accountChoices } from "../../shared/schema/accounts.ts";
import { type AccountRef } from "../../shared/schema/quotas.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import {
  orchestratorNames,
  type OrchestratorId,
  type Provider,
} from "../../shared/schema/tools.ts";
import { computerOf, type ComputerId } from "../../shared/places.ts";
import { useChoices, useClick } from "../lib/clicking.ts";
import { read } from "../lib/connection.ts";
import { providerOf, toolName } from "../../shared/tool-names.ts";
import { ClickNote } from "./ClickNotes.tsx";

// Where the default account comes from: a checkout, or wherever a run starts. A team and
// a folder that is not in Ducky have none.
export type Place = (
  | { project: string }
  // A task that belongs to a project.
  | { run: string }
  | Record<never, never>
) & {
  // Another computer, which has its own accounts, tools and models.
  computer?: ComputerId;
};

export const placeOf = (
  sourceId: string,
  // A project without a folder on this Mac has nothing to choose there.
  computer = computerOf(sourceId),
): Place => ({
  ...(!isTeamId(sourceId) && { project: sourceId }),
  ...(computer && { computer }),
});

const readAccounts = (
  orchestrator: OrchestratorId,
  provider: Provider,
  signal: AbortSignal,
  place?: Place,
) =>
  read(
    "/api/accounts?" +
      new URLSearchParams({
        ...{ orchestrator, provider },
        ...JSON.parse(JSON.stringify(place ?? {})),
      }),
    accountChoices,
    { signal, failure: "Cannot load the accounts." },
  );

// The same ID can name another account in another tool.
export const accountScope = (tool: OrchestratorId, provider: Provider) =>
  tool + "." + provider;

export function useAccount({
  orchestrator,
  provider,
  place,
  enabled,
  picked: chosen,
  usual,
  pick,
}: {
  orchestrator: OrchestratorId;
  provider: Provider;
  place: Place;
  enabled: boolean;
  // The account that the form was filled with, or that the user chose.
  picked?: string;
  // The one of its bot, which another computer can have too.
  usual?: string;
  pick: (id: string) => void;
}) {
  const scope = accountScope(orchestrator, provider);
  const choices = useChoices("account");
  // Read once for each form and after a refusal, so the choice cannot change under the user.
  const query = useQuery({
    enabled,
    queryKey: ["accounts", orchestrator, provider, place],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      readAccounts(orchestrator, provider, signal, place),
    // The default that the owner just chose.
    select: (data) =>
      choices
        .filter(
          (c) =>
            c.sourceId === data.sourceId &&
            accountScope(c.orchestrator, c.provider) === scope,
        )
        .reduce(
          (old, c) => ({ ...old, preferred: c.account ?? undefined }),
          data,
        ),
  });
  const { accounts, preferred } = query.data ?? { accounts: [] };
  const isThere = accounts.some((a) => a.id === usual && a.usable);
  const picked = chosen ?? (place.computer && isThere ? usual : undefined);
  // Ducky takes no account of another computer by itself, also when it is the only one.
  const asks = place.computer && !picked && !preferred;
  return {
    ...{ scope, orchestrator, provider, query, picked },
    // Who chose it, if somebody did.
    chosen,
    account:
      query.isSuccess && !asks ? accountFor(query.data, picked) : undefined,
    pick,
  };
}

// For a tool with one active account.
export const ActiveAccountNote = ({
  orchestrator,
  provider,
}: {
  orchestrator: OrchestratorId;
  provider: Provider;
}) => (
  <small>
    {orchestratorNames[orchestrator]} also uses this account for the next{" "}
    {toolName({ orchestrator, provider })} agents that you start there by hand.
  </small>
);

// For an agent of such a tool that Ducky sent no work to.
export const mayUseActive = (tool: OrchestratorId) =>
  `${orchestratorNames[tool]} may use its active account.`;

// What to say about the account that a form cannot use.
export function accountProblem({
  orchestrator,
  provider,
  query,
  account,
  picked,
}: ReturnType<typeof useAccount>) {
  if (query.isPending || account) return;
  if (query.isError) return query.error.message;
  const tool = orchestratorNames[orchestrator];
  const { accounts, preferred } = query.data;
  const wanted = picked ?? preferred;
  const known = accounts.find((a) => a.id === wanted);
  if (!accounts.length)
    return `${tool} has no ${toolName({ orchestrator, provider })} account.`;
  if (!wanted)
    return accounts.length > 1 || accounts[0].usable
      ? "Choose an account."
      : `The ${toolName({ orchestrator, provider })} account is signed out in ${tool}.`;
  return [
    (picked ? "The selected account" : "The default account of this project") +
      (known ? `, ${known.name},` : ""),
    !known
      ? "was removed"
      : known.unread
        ? "could not be checked"
        : "was signed out",
    `in ${tool}. Choose another account.`,
  ].join(" ");
}

export function AccountField({
  choice,
}: {
  choice: ReturnType<typeof useAccount>;
}) {
  const { orchestrator, provider, query, account, picked, pick } = choice;
  const tool = orchestratorNames[orchestrator];
  const act = useClick();
  const scope = `account ${query.data?.sourceId} ${choice.scope}`;
  function save(id: string | null) {
    // Removing the default must not also change the account of this run.
    if (account) pick(account.id);
    const sourceId = query.data?.sourceId;
    if (!sourceId) return;
    act({
      ...{ kind: "account", title: "Default account", scope },
      request: { sourceId, orchestrator, provider, account: id },
    });
  }
  if (query.isPending) return <small>Loading accounts…</small>;
  if (query.isError)
    return (
      <small role="alert">
        {query.error.message}{" "}
        <button onClick={() => query.refetch()}>Retry</button>
      </small>
    );
  const { accounts, preferred } = query.data;
  const saved = accounts.find((a) => a.id === preferred);
  const lost = !!preferred && !saved?.usable;
  // What to say about the account that the form cannot use.
  const wanted = picked ?? preferred;
  const missing = !account && wanted;
  const gone = !!picked && !account && accounts.length > 0;
  const isDefault = !!account && account.id === preferred;
  // The one that is left still needs a choice.
  if (
    accounts.length < 2 &&
    !lost &&
    !gone &&
    (account || !accounts[0]?.usable)
  )
    return account?.unlisted ? (
      <small>
        {tool} does not list the accounts of{" "}
        {toolName({ orchestrator, provider })}, so Ducky uses the active one.
      </small>
    ) : account ? null : (
      <small role="alert">
        {accounts.length
          ? `The ${toolName({ orchestrator, provider })} account is signed out in ${tool}. Sign in there, then `
          : `${tool} has no ${toolName({ orchestrator, provider })} account. Add one there, then `}
        <button onClick={() => query.refetch()}>retry</button>.
      </small>
    );
  return (
    <>
      <label>
        Account
        <select
          value={account?.id ?? ""}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="" disabled>
            Choose an account
          </option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id} disabled={!a.usable}>
              {a.name}
              {!a.usable &&
                (a.unread ? " · Could not be checked" : " · Signed out")}
            </option>
          ))}
        </select>
      </label>
      {missing && (
        <small role="alert">
          {accountProblem(choice)}
          {!accounts.some((a) => a.usable) && (
            <button onClick={() => query.refetch()}>Retry</button>
          )}
        </small>
      )}
      {toolOf(orchestrator).activeAccount && (
        <ActiveAccountNote {...{ orchestrator, provider }} />
      )}
      {query.data.sourceId && (
        <div className="defaults">
          <span role="status">
            {isDefault
              ? "Default account of this project."
              : "Use this account each time in this project."}
          </span>
          {!isDefault && (
            <button
              disabled={!account}
              onClick={() => account && save(account.id)}
            >
              Set as project default
            </button>
          )}
          {preferred && (
            <button onClick={() => save(null)}>Remove default</button>
          )}
        </div>
      )}
      {query.data.sourceId && <ClickNote scope={scope} />}
    </>
  );
}

// The name of an account, or why there is none. Only this address gives it.
export function useAccountName({
  orchestrator,
  provider,
  account,
  computer,
}: Partial<AccountRef> &
  Pick<AccountRef, "orchestrator"> & { computer?: ComputerId }): {
  name?: string;
  problem?: string;
} {
  const known = !!provider && !!account;
  const query = useQuery({
    enabled: known,
    queryKey: ["account-names", orchestrator, provider, computer],
    staleTime: 60000,
    retry: false,
    queryFn: ({ signal }) =>
      readAccounts(orchestrator, provider!, signal, computer && { computer }),
  });
  if (!known) return { problem: "Account unknown" };
  if (query.isPending) return { problem: "Loading account…" };
  if (query.isError) return { problem: "Account name unavailable" };
  const name = query.data.accounts.find((a) => a.id === account)?.name;
  return name
    ? { name }
    : { problem: "Account removed from " + orchestratorNames[orchestrator] };
}

export function AgentAccount({ agent }: { agent: Agent }) {
  const { orchestrator, account } = agent;
  const provider = providerOf(agent);
  const { name, problem } = useAccountName({
    ...{ orchestrator, provider, account },
    computer: computerOf(agent.id),
  });
  if (!name) return <>{problem}</>;
  return (
    <>
      Account · {name}
      {/* The tool does not tell when a chat moves to another account. */}
      {toolOf(orchestrator).activeAccount && " · when Ducky last sent it work"}
    </>
  );
}
