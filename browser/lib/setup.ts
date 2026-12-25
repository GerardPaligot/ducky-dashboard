import { botsOf, suggestedFor } from "../../shared/bots.ts";
import { type BotSettings } from "../../shared/schema/bots.ts";
import { launchSettings } from "../../shared/schema/launch.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { stored } from "./connection.ts";

export type Settings = ReturnType<typeof launchSettings.parse>;

// The tool, account, model and reasoning of an agent. The defaults of this browser
// name no account.
export type Setup = Omit<BotSettings, "account"> & { account?: string };

export const sameSettings = (a: Settings, b: Settings) =>
  a.provider === b.provider &&
  a.model === b.model &&
  a.reasoning === b.reasoning;

const keyOf = (job: ProfileId, tool: OrchestratorId, second = false) =>
  stored(
    `defaults.${second ? "second." : ""}${tool === "paseo" ? "" : tool + "."}${job}`,
  );

function readDefaults(key: string): Settings | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? launchSettings.parse(JSON.parse(raw)) : undefined;
  } catch {
    return undefined;
  }
}

// What this browser saved for a run without a project.
export const browserDefaults = (job: ProfileId, tool: OrchestratorId) =>
  readDefaults(keyOf(job, tool));

export const saveDefaults = (
  job: ProfileId,
  tool: OrchestratorId,
  settings: Settings,
) => localStorage.setItem(keyOf(job, tool), JSON.stringify(settings));

export const removeDefaults = (job: ProfileId, tool: OrchestratorId) =>
  localStorage.removeItem(keyOf(job, tool));

export const standard: Settings = { provider: "codex" };

// What a new bot starts with: the choices saved for this job in the project, the
// defaults of this browser, then the standard ones. A second bot for the same job
// is another provider, so that the two can be compared.
export function setupFor(
  { bots = [], suggestions }: Pick<Snapshot, "bots" | "suggestions">,
  { sourceId, job }: { sourceId: string; job: ProfileId },
  orchestrator: OrchestratorId,
): Setup {
  const saved = suggestedFor(suggestions, { sourceId, job }, bots);
  if (saved) return saved;
  const first = botsOf(bots, sourceId).find((b) => b.job === job);
  return {
    ...(readDefaults(keyOf(job, orchestrator, !!first)) ??
      (first?.settings.provider === "codex"
        ? { provider: "claude" as const }
        : standard)),
    orchestrator,
  };
}
