import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { accountFor } from "../../shared/launch.ts";
import { accountChoices } from "../../shared/schema/accounts.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  orchestratorNames,
  provider as knownProvider,
  providerNames,
  type OrchestratorId,
  type Provider,
} from "../../shared/schema/tools.ts";
import { save } from "../lib/connection.ts";
import { demoAccounts, saveDemoAccount } from "../lib/demo.ts";

// Where the default account comes from: a checkout, or wherever a run starts.
export type Place = { project: string } | { run: string };

async function readAccounts(
  orchestrator: OrchestratorId,
  provider: Provider,
  demo: boolean,
  place?: Place,
  signal?: AbortSignal,
) {
  if (demo)
    return demoAccounts(
      orchestrator,
      provider,
      place && ("project" in place ? place.project : "mobile"),
    );
  const response = await fetch(
    "/api/accounts?" +
      new URLSearchParams({ orchestrator, provider, ...place }),
    { signal },
  );
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      typeof body.error === "string" ? body.error : "Cannot load the accounts.",
    );
  return accountChoices.parse(body);
}

export function useAccount({
  orchestrator,
  provider,
  place,
  demo,
  enabled,
  initial = "",
}: {
  orchestrator: OrchestratorId;
  provider: Provider;
  place: Place;
  demo: boolean;
  enabled: boolean;
  // The account of a plan that is being changed.
  initial?: string;
}) {
  const scope = orchestrator + "." + provider;
  const [choice, setChoice] = useState({ scope, id: initial });
  // Read once for each form and after a refusal, so the choice cannot change under the user.
  const query = useQuery({
    enabled,
    queryKey: ["accounts", orchestrator, provider, place, demo],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      readAccounts(orchestrator, provider, demo, place, signal),
  });
  const picked = (choice.scope === scope && choice.id) || undefined;
  return {
    scope,
    orchestrator,
    provider,
    query,
    account: query.isSuccess ? accountFor(query.data, picked) : undefined,
    pick: (id: string) => setChoice({ scope, id }),
  };
}

// Launching or reusing an agent changes the active account of Orca.
export const OrcaNote = ({ provider }: { provider: Provider }) => (
  <small>
    Orca also uses this account for the next {providerNames[provider]} agents
    that you start there by hand.
  </small>
);

export function AccountField({
  choice,
  csrf,
  demo,
}: {
  choice: ReturnType<typeof useAccount>;
  csrf?: string;
  demo: boolean;
}) {
  const { orchestrator, provider, query, account, pick } = choice;
  const tool = orchestratorNames[orchestrator];
  const saving = useMutation({
    mutationFn: async (id: string | null) => {
      // Removing the default must not also change the account of this run.
      if (account) pick(account.id);
      const sourceId = query.data?.sourceId;
      if (!sourceId) return;
      const value = { sourceId, orchestrator, provider, account: id };
      if (demo) saveDemoAccount(value);
      else await save("/api/accounts", csrf, value);
      await query.refetch();
    },
  });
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
  const isDefault = !!account && account.id === preferred;
  // The account picked before can be gone. The one that is left still needs a choice.
  if (accounts.length < 2 && !lost && (account || !accounts[0]?.usable))
    return account ? null : (
      <small role="alert">
        {accounts.length
          ? `The ${providerNames[provider]} account is signed out in ${tool}. Sign in there, then `
          : `${tool} has no ${providerNames[provider]} account. Add one there, then `}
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
      {lost && !account && (
        <small role="alert">
          The default account of this project{" "}
          {!saved
            ? "was removed"
            : saved.unread
              ? "could not be checked"
              : "was signed out"}{" "}
          in {tool}. Choose another account.
        </small>
      )}
      {orchestrator === "orca" && <OrcaNote provider={provider} />}
      <div className="defaults">
        <span role="status">
          {saving.isError
            ? saving.error.message
            : isDefault
              ? "Default account of this project."
              : "Use this account each time in this project."}
        </span>
        {!isDefault && (
          <button
            disabled={!account || saving.isPending}
            onClick={() => account && saving.mutate(account.id)}
          >
            Set as project default
          </button>
        )}
        {preferred && (
          <button
            disabled={saving.isPending}
            onClick={() => saving.mutate(null)}
          >
            Remove default
          </button>
        )}
      </div>
    </>
  );
}

export function AgentAccount({ agent, demo }: { agent: Agent; demo: boolean }) {
  const { orchestrator, account } = agent;
  const { data: provider } = knownProvider.safeParse(
    agent.provider.split("/")[0].toLowerCase(),
  );
  const known = !!provider && !!account;
  const query = useQuery({
    enabled: known,
    queryKey: ["account-names", orchestrator, provider, demo],
    staleTime: 60000,
    retry: false,
    queryFn: ({ signal }) =>
      readAccounts(orchestrator, provider!, demo, undefined, signal),
  });
  if (!known) return <>Account unknown</>;
  if (query.isPending) return <>Loading account…</>;
  if (query.isError) return <>Account name unavailable</>;
  const name = query.data.accounts.find((a) => a.id === account)?.name;
  if (!name) return <>Account removed from {orchestratorNames[orchestrator]}</>;
  return (
    <>
      Account · {name}
      {/* Orca does not tell when a chat moves to another account. */}
      {orchestrator === "orca" && " · when Ducky last sent it work"}
    </>
  );
}
