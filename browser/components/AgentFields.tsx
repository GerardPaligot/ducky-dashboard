import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import {
  launchModels,
  launchSettings,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import { profiles, type ProfileId } from "../../shared/schema/profiles.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { demoModels } from "../lib/demo.ts";
import { AccountField, useAccount, type Place } from "./Accounts.tsx";
import {
  OrchestratorSelect,
  defaultOrchestrator,
  firstOrchestrator,
} from "./OrchestratorSelect.tsx";

type Settings = ReturnType<typeof launchSettings.parse>;

// The second agent of a comparison keeps its own defaults.
const standards = {
  first: { provider: "codex" },
  second: { provider: "claude" },
} satisfies Record<string, Settings>;

// The tool, account, model and reasoning of one agent, with the defaults saved
// for each profile and tool.
export function useAgentChoice({
  demo,
  tools,
  profile,
  place,
  enabled = true,
  side = "first",
  initial,
}: {
  demo: boolean;
  // The tools that know the project and are answering.
  tools: OrchestratorId[];
  profile: ProfileId;
  place: Place;
  enabled?: boolean;
  side?: keyof typeof standards;
  // The choices of a plan that is being changed.
  initial?: LaunchRequest;
}) {
  const standard: Settings = standards[side];
  const [orchestrator, setTool] = useState(
    () => initial?.orchestrator ?? firstOrchestrator(demo, tools),
  );
  // Name the tool whenever it is not simply the default.
  const [preferred] = useState(() => defaultOrchestrator(demo));
  const key = (id: ProfileId, tool: OrchestratorId) =>
    `ducky.${demo ? "demo" : "live"}.defaults.${side === "second" ? "second." : ""}${tool === "paseo" ? "" : tool + "."}${id}`;
  function saved(id: ProfileId, tool: OrchestratorId): Settings {
    try {
      const raw = localStorage.getItem(key(id, tool));
      return raw ? launchSettings.parse(JSON.parse(raw)) : standard;
    } catch {
      return standard;
    }
  }
  const [settings, setSettings] = useState<Settings>(() => {
    if (!initial) return saved(profile, orchestrator);
    const { provider, model, reasoning } = initial;
    return { provider, model, reasoning };
  });
  const [message, setMessage] = useState("");
  function change(next: Settings) {
    setSettings(next);
    setMessage("");
  }
  function persist(reset: boolean) {
    try {
      if (reset) {
        localStorage.removeItem(key(profile, orchestrator));
        setSettings(standard);
      } else {
        localStorage.setItem(
          key(profile, orchestrator),
          JSON.stringify(settings),
        );
      }
      setMessage(reset ? "Defaults reset." : "Defaults saved.");
    } catch {
      setMessage("Cannot change defaults in this browser.");
    }
  }
  const { provider, model, reasoning } = settings;
  const accounts = useAccount({
    orchestrator,
    provider,
    place,
    demo,
    enabled,
    initial: initial?.account,
  });
  const { account } = accounts;
  const catalog = useQuery({
    enabled: enabled && !accounts.query.isPending,
    queryKey: ["models", orchestrator, provider, account?.id, demo],
    staleTime: 60000,
    retry: false,
    queryFn: async ({ signal }) => {
      if (demo) return demoModels[provider];
      const response = await fetch(
        "/api/models?" +
          new URLSearchParams({
            orchestrator,
            provider,
            ...(account && { account: account.id }),
          }),
        { signal },
      );
      if (!response.ok)
        throw new Error(
          `Cannot load ${orchestratorNames[orchestrator]} models.`,
        );
      return launchModels.parse(await response.json());
    },
  });
  const current = catalog.data?.find((m) => m.id === model);
  const levels = current?.thinkingOptionIds ?? [];
  const unavailable =
    !!model && (!current || (!!reasoning && !levels.includes(reasoning)));
  return {
    demo,
    tools,
    profile,
    settings,
    change,
    message,
    persist,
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
      setTool(tool);
      change(saved(profile, tool));
    },
    // Call it when the profile changes, because each one has its defaults.
    load: (id: ProfileId) => change(saved(id, orchestrator)),
    value: { ...settings, orchestrator, account: account?.id },
    blocked: unavailable || !account || !tools.includes(orchestrator),
  };
}

export function AgentFields({
  choice,
  csrf,
  children,
}: {
  choice: ReturnType<typeof useAgentChoice>;
  csrf?: string;
  // A field to show next to the provider.
  children?: ReactNode;
}) {
  const { demo, tools, accounts, catalog, current, levels, unavailable } =
    choice;
  const { change, persist } = choice;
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
      <AccountField
        key={accounts.scope}
        choice={accounts}
        csrf={csrf}
        demo={demo}
      />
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
            disabled={!levels.length}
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
        unavailable && (
          <small role="alert">
            This choice is unavailable. Change the model or reasoning.
          </small>
        )
      )}
      <div className="defaults">
        <span role="status">
          {choice.message ||
            `Save choices for ${profiles.find((p) => p.id === choice.profile)?.label} in this browser.`}
        </span>
        <button disabled={unavailable} onClick={() => persist(false)}>
          Save defaults
        </button>
        <button onClick={() => persist(true)}>Reset defaults</button>
      </div>
    </>
  );
}
