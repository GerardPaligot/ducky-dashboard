import { type Bot, type BotSettings } from "../../shared/schema/bots.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { useAccountName } from "./Accounts.tsx";

// The accounts that the bots of a team use, each one once.
export function TeamAccounts({ bots }: { bots: Bot[] }) {
  const all = Map.groupBy(bots, ({ settings }) =>
    [settings.orchestrator, settings.provider, settings.account].join(" "),
  );
  return (
    <span className="team-accounts">
      {[...all].map(([key, [{ settings }]]) => (
        <AccountLine key={key} settings={settings} />
      ))}
    </span>
  );
}

function AccountLine({ settings }: { settings: BotSettings }) {
  const { name, problem } = useAccountName(settings);
  return (
    <small className={name ? undefined : "muted"}>
      {toolName(settings)} in {orchestratorNames[settings.orchestrator]}:{" "}
      {name ?? problem}
    </small>
  );
}
