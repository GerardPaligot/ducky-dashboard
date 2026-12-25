import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode, type SetStateAction } from "react";
import { accountFor } from "../../shared/launch.ts";
import { type ConfigurationChange } from "../../shared/schema/configurations.ts";
import {
  launchModels,
  launchSettings,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import { profiles, type ProfileId } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { client } from "../lib/client.ts";
import {
  configurationOf,
  fill,
  sameSettings,
  withChange,
  type Choices,
  type Filled,
  type Settings,
  type Side,
} from "../lib/configurations.ts";
import { read, send, stored } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  AccountField,
  accountScope,
  useAccount,
  type Place,
} from "./Accounts.tsx";
import {
  OrchestratorSelect,
  defaultOrchestrator,
  firstOrchestrator,
} from "./OrchestratorSelect.tsx";

const labelOf = (id: ProfileId) => profiles.find((p) => p.id === id)!.label;

// The fields that the user can change, and what filled them. A form that is
// filled again has a new `filled`, even with the same choices.
interface Form {
  filled: Filled;
  orchestrator: OrchestratorId;
  settings: Settings;
  // The account for each tool and provider.
  picks: Record<string, string>;
}

function filledForm(filled: Filled): Form {
  const { orchestrator, account, provider, model, reasoning } = filled.choices;
  return {
    filled,
    orchestrator,
    settings: { provider, model, reasoning },
    picks: account ? { [accountScope(orchestrator, provider)]: account } : {},
  };
}

// The tool, account, model and reasoning of one agent. A configuration saved in
// the project fills them, or the defaults of this browser for each profile and tool.
export function useAgentChoice({
  tools,
  profile,
  sourceId,
  place,
  enabled = true,
  side = "first",
  initial,
}: {
  // The tools that know the project and are answering.
  tools: OrchestratorId[];
  profile: ProfileId;
  // The checkout whose configurations apply.
  sourceId?: string;
  place: Place;
  enabled?: boolean;
  side?: Side;
  // The choices of a plan that is being changed.
  initial?: LaunchRequest;
}) {
  const { data, refresh } = useDucky();
  const { configurations = [] } = data;
  // The tool of a form that nothing saved fills. One that stops answering later
  // does not move the form.
  const [opening] = useState(() => firstOrchestrator(tools));
  // Name the tool whenever it is not simply the default.
  const [preferred] = useState(defaultOrchestrator);
  const key = (id: ProfileId, tool: OrchestratorId) =>
    stored(
      `defaults.${side === "second" ? "second." : ""}${tool === "paseo" ? "" : tool + "."}${id}`,
    );
  function saved(id: ProfileId, tool: OrchestratorId): Settings | undefined {
    try {
      const raw = localStorage.getItem(key(id, tool));
      return raw ? launchSettings.parse(JSON.parse(raw)) : undefined;
    } catch {
      return undefined;
    }
  }
  const next = (id: ProfileId, tool = opening, list = configurations) =>
    fill(
      list,
      { sourceId, side, profile: id },
      { orchestrator: tool, browser: saved(id, tool) },
    );
  // Only opening the form, another profile and a removal fill it. A refresh never does.
  const [form, setForm] = useState(() =>
    filledForm(initial ? { from: "plan", choices: initial } : next(profile)),
  );
  const [failed, setFailed] = useState("");
  const { filled, orchestrator, settings } = form;
  const { provider, model, reasoning } = settings;
  const saving = useMutation({
    async mutationFn({
      change,
      after,
    }: {
      change: ConfigurationChange;
      after: Filled;
    }) {
      await send("/api/configurations", change);
      // A refresh can take seconds, and another profile can be chosen before.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) =>
          old && {
            ...old,
            configurations: withChange(old.configurations ?? [], change),
          },
      );
      // The form can have another profile by now.
      setForm((old) =>
        old.filled !== filled
          ? old
          : change.settings
            ? {
                ...old,
                filled: after,
                // The account can be the default one, which nobody picked.
                picks: { ...filledForm(after).picks, ...old.picks },
              }
            : filledForm(after),
      );
      await refresh();
    },
  });
  function update(value: SetStateAction<Form>) {
    setForm(value);
    setFailed("");
    if (saving.isError) saving.reset();
  }
  // The defaults of this browser hold no account, so the one on screen stays.
  const loadBrowser = (id: ProfileId, tool: OrchestratorId) =>
    update({ ...filledForm(next(id, tool, [])), picks: form.picks });
  const scope = accountScope(orchestrator, provider);
  const accounts = useAccount({
    orchestrator,
    provider,
    place,
    enabled,
    picked: form.picks[scope],
    pick: (id) =>
      update((old) => ({ ...old, picks: { ...old.picks, [scope]: id } })),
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
  const value: Choices = { ...settings, orchestrator, account: account?.id };
  const blocked = unavailable || !account || !tools.includes(orchestrator);
  const { from, choices } = filled;
  const usual =
    accounts.query.data && accountFor(accounts.query.data, choices.account);
  const changed =
    orchestrator !== choices.orchestrator ||
    !sameSettings(settings, choices) ||
    (accounts.picked !== choices.account && account?.id !== usual?.id);
  const hasOwn =
    !!sourceId &&
    !!configurationOf(configurations, { sourceId, side, profile });
  const origins: Record<Filled["from"], string> = {
    profile: `Saved for ${labelOf(profile)} in this project.`,
    all:
      "Saved for all profiles in this project." +
      (hasOwn ? ` ${labelOf(profile)} keeps its own.` : ""),
    browser: "Defaults saved in this browser.",
    standard: "Standard choices.",
    plan: "Choices of this plan.",
  };
  const removable = from === "profile" || from === "all";
  const keyOf = (from: Filled["from"]) => ({
    sourceId: sourceId!,
    side,
    profile: from === "all" ? ("all" as const) : profile,
  });
  function save(from: "profile" | "all") {
    if (!account) return;
    const settings = { ...value, account: account.id };
    saving.mutate({
      change: { ...keyOf(from), settings },
      after: { from, choices: settings },
    });
  }
  function remove() {
    const change = { ...keyOf(from), settings: null };
    saving.mutate({
      change,
      after: next(profile, opening, withChange(configurations, change)),
    });
  }
  return {
    tools,
    settings,
    change: (settings: Settings) => update({ ...form, settings }),
    accounts,
    catalog,
    current,
    levels,
    unavailable,
    showTool:
      tools.length > 1 ||
      !tools.includes(orchestrator) ||
      orchestrator !== preferred,
    setTool(tool: OrchestratorId) {
      if (from === "browser" || from === "standard") loadBrowser(profile, tool);
      else update({ ...form, orchestrator: tool });
    },
    // Call it when the profile changes.
    load(id: ProfileId) {
      if (sourceId) update(filledForm(next(id)));
      else loadBrowser(id, orchestrator);
    },
    value,
    blocked,
    status:
      saving.error?.message ||
      failed ||
      (changed ? "Changed for this launch only." : origins[from]),
    pending: saving.isPending,
    profileLabel: labelOf(profile),
    save,
    remove: sourceId && removable ? remove : undefined,
    inProject: !!sourceId,
    saveDefaults() {
      try {
        localStorage.setItem(
          key(profile, orchestrator),
          JSON.stringify(settings),
        );
        update({ ...form, filled: { from: "browser", choices: value } });
      } catch {
        setFailed(browserFailure);
      }
    },
    resetDefaults:
      !sourceId || from === "browser"
        ? () => {
            try {
              localStorage.removeItem(key(profile, orchestrator));
              loadBrowser(profile, orchestrator);
            } catch {
              setFailed(browserFailure);
            }
          }
        : undefined,
  };
}

const browserFailure = "Cannot change defaults in this browser.";

export function AgentFields({
  choice,
  children,
}: {
  choice: ReturnType<typeof useAgentChoice>;
  // A field to show next to the provider.
  children?: ReactNode;
}) {
  const { tools, accounts, catalog, current, levels, unavailable } = choice;
  const { change } = choice;
  const { provider, model, reasoning } = choice.settings;
  return (
    <>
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
      {choice.showTool && (
        <OrchestratorSelect
          options={tools}
          value={choice.value.orchestrator}
          onChange={choice.setTool}
        />
      )}
      <AccountField key={accounts.scope} choice={accounts} />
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
        // Without an account, these are not the models of the one to use.
        accounts.account &&
        unavailable && (
          <small role="alert">
            {current
              ? `The reasoning level ${reasoning} is not available for ${current.model} any more.`
              : `The model ${model} is not available any more.`}{" "}
            Choose another one.
          </small>
        )
      )}
      <div className={choice.inProject ? "defaults stacked" : "defaults"}>
        <span role="status">{choice.status}</span>
        {choice.inProject ? (
          <>
            <button
              disabled={choice.blocked || choice.pending}
              onClick={() => choice.save("profile")}
            >
              Save for {choice.profileLabel}
            </button>
            <button
              disabled={choice.blocked || choice.pending}
              onClick={() => choice.save("all")}
            >
              Save for all profiles
            </button>
          </>
        ) : (
          <button disabled={unavailable} onClick={choice.saveDefaults}>
            Save defaults
          </button>
        )}
        {choice.remove && (
          <button disabled={choice.pending} onClick={choice.remove}>
            Remove saved configuration
          </button>
        )}
        {choice.resetDefaults && (
          <button disabled={choice.pending} onClick={choice.resetDefaults}>
            Reset defaults
          </button>
        )}
      </div>
    </>
  );
}
