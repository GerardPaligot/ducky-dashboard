import { useKept } from "../lib/forms.ts";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { accountFor } from "../../shared/launch.ts";
import { launchModels } from "../../shared/schema/launch.ts";
import {
  orchestratorNames,
  providerNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { sameSettings, type Settings, type Setup } from "../lib/setup.ts";
import { removedTool } from "../lib/work.ts";
import {
  AccountField,
  accountProblem,
  accountScope,
  useAccount,
  type Place,
} from "./Accounts.tsx";
import {
  OrchestratorSelect,
  defaultOrchestrator,
  missingTool,
} from "./OrchestratorSelect.tsx";

// The fields that the user can change, and what filled them.
interface Form {
  filled: Setup;
  orchestrator: OrchestratorId;
  settings: Settings;
  // The account for each tool and provider.
  picks: Record<string, string>;
}

function filledForm(filled: Setup): Form {
  const { orchestrator, account, provider, model, reasoning } = filled;
  return {
    filled,
    orchestrator,
    settings: { provider, model, reasoning },
    picks: account ? { [accountScope(orchestrator, provider)]: account } : {},
  };
}

// The tool, account, model and reasoning of one agent. `initial` fills them once, and
// `fill` again. A refresh never does.
export function useAgentChoice({
  name,
  tools,
  place,
  enabled = true,
  initial,
}: {
  // Its name in the form that keeps it.
  name?: string;
  // The tools that know the project and are answering.
  tools: OrchestratorId[];
  place: Place;
  enabled?: boolean;
  initial: Setup | (() => Setup);
}) {
  const { data } = useDucky();
  // Name the tool whenever it is not simply the default.
  const [preferred] = useState(defaultOrchestrator);
  const [form, setForm] = useKept(name, () =>
    filledForm(typeof initial === "function" ? initial() : initial),
  );
  const where = "project" in place || "run" in place ? undefined : "here";
  const { filled, orchestrator, settings } = form;
  const { provider, model, reasoning } = settings;
  const scope = accountScope(orchestrator, provider);
  const accounts = useAccount({
    orchestrator,
    provider,
    place,
    enabled,
    picked: form.picks[scope],
    pick: (id) =>
      setForm((old) => ({ ...old, picks: { ...old.picks, [scope]: id } })),
  });
  const { account } = accounts;
  const catalog = useQuery({
    enabled: enabled && !accounts.query.isPending,
    queryKey: ["models", orchestrator, provider, account?.id],
    staleTime: 60000,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/models?" +
          new URLSearchParams({
            orchestrator,
            provider,
            ...(account && { account: account.id }),
          }),
        launchModels,
        { signal },
      ),
  });
  const current = catalog.data?.find((m) => m.id === model);
  const levels = current?.thinkingOptionIds ?? [];
  const unavailable =
    !!model && (!current || (!!reasoning && !levels.includes(reasoning)));
  const usual =
    accounts.query.data && accountFor(accounts.query.data, filled.account);
  const lostModel =
    catalog.isSuccess && !!catalog.data.length && !!account && unavailable
      ? current
        ? `The reasoning level ${reasoning} is not available for ${current.model} any more. Choose another one.`
        : `The model ${model} is not available any more. Choose another one.`
      : undefined;
  return {
    ...{ tools, where },
    settings,
    change: (settings: Settings) => setForm({ ...form, settings }),
    accounts,
    catalog,
    current,
    levels,
    unavailable,
    lostModel,
    showTool:
      tools.length > 1 ||
      !tools.includes(orchestrator) ||
      orchestrator !== preferred,
    setTool: (tool: OrchestratorId) => setForm({ ...form, orchestrator: tool }),
    // With `keep`, the accounts on screen stay.
    fill: (setup: Setup, keep = false) =>
      setForm((old) => ({
        ...filledForm(setup),
        ...(keep && { picks: old.picks }),
      })),
    value: { ...settings, orchestrator, account: account?.id } as Setup,
    // The short reason why it cannot start, also while Ducky still reads.
    blocked: !tools.includes(orchestrator)
      ? "Its tool is not available."
      : accounts.query.isPending
        ? "Reading the accounts…"
        : !account
          ? "It has no account to use."
          : !unavailable
            ? undefined
            : catalog.isPending
              ? "Reading the models…"
              : "Its model cannot be used.",
    changed:
      orchestrator !== filled.orchestrator ||
      !sameSettings(settings, filled) ||
      (accounts.picked !== filled.account && account?.id !== usual?.id),
    // What the owner must change. Nothing while Ducky still reads.
    problem: !enabled
      ? undefined
      : !tools.includes(orchestrator)
        ? ("project" in place &&
            removedTool(orchestrator, data, place.project)) ||
          missingTool(orchestrator, tools, where)
        : (accountProblem(accounts) ??
          lostModel ??
          (model && (catalog.isError || catalog.data?.length === 0)
            ? "Ducky could not read the models to check this one."
            : undefined)),
  };
}

export type AgentChoice = ReturnType<typeof useAgentChoice>;

// All of it in one line.
export function SetupLine({ choice }: { choice: AgentChoice }) {
  const { orchestrator, provider, model, reasoning } = choice.value;
  return (
    <>
      {[
        orchestratorNames[orchestrator],
        providerNames[provider],
        choice.accounts.account?.name,
        choice.current?.model ?? model ?? "Default model",
        reasoning ?? "Default reasoning",
      ]
        .filter(Boolean)
        .join(" · ")}
    </>
  );
}

export function AgentFields({
  choice,
  provider: showProvider = true,
  setTool = choice.setTool,
  use,
  children,
}: {
  choice: AgentChoice;
  // What the account used, in a form that starts an agent.
  use?: ReactNode;
  // Off where only a bot chooses the provider.
  provider?: boolean;
  setTool?: (tool: OrchestratorId) => void;
  // A field to show next to the provider.
  children?: ReactNode;
}) {
  const { tools, accounts, catalog, current, levels, lostModel } = choice;
  const { change } = choice;
  const { provider, model, reasoning } = choice.settings;
  return (
    <>
      {showProvider && (
        <div
          className={
            children === undefined ? undefined : "grid grid-cols-2 gap-3"
          }
        >
          {children}
          <label>
            Provider
            <select
              value={provider}
              onChange={(e) =>
                change({
                  provider: e.target.value === "claude" ? "claude" : "codex",
                })
              }
            >
              <option value="codex">Codex</option>
              <option value="claude">Claude Code</option>
            </select>
          </label>
        </div>
      )}
      {choice.showTool && (
        <OrchestratorSelect
          options={tools}
          value={choice.value.orchestrator}
          where={choice.where}
          onChange={setTool}
        />
      )}
      <AccountField key={accounts.scope} choice={accounts} />
      {use}
      <div className="grid grid-cols-2 gap-3">
        <label>
          Model
          <select
            value={model ?? ""}
            onChange={(e) =>
              change({ provider, model: e.target.value || undefined })
            }
          >
            <option value="">Default</option>
            {model && !current && (
              <option value={model} disabled>
                {model}
              </option>
            )}
            {catalog.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.model}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reasoning
          <select
            value={reasoning ?? ""}
            disabled={!levels.length && !reasoning}
            onChange={(e) =>
              change({
                provider,
                model,
                reasoning: e.target.value || undefined,
              })
            }
          >
            <option value="">
              {current?.defaultThinkingOptionId
                ? "Default · " + current.defaultThinkingOptionId
                : "Default"}
            </option>
            {reasoning && !levels.includes(reasoning) && (
              <option value={reasoning} disabled>
                {reasoning}
              </option>
            )}
            {levels.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
      </div>
      {catalog.isPending ? (
        <small>Loading models…</small>
      ) : catalog.isError || !catalog.data.length ? (
        <small role="alert">
          Models unavailable. Choose the provider default or{" "}
          <button onClick={() => catalog.refetch()}>retry</button>.
        </small>
      ) : (
        lostModel && <small role="alert">{lostModel}</small>
      )}
    </>
  );
}
