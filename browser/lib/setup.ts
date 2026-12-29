import { firstTool } from "../../services/index.ts";
import { suggestedFor } from "../../shared/bots.ts";
import { type BotSettings } from "../../shared/schema/bots.ts";
import { launchSettings } from "../../shared/schema/launch.ts";
import { usesOf, type KindId } from "../../shared/schema/kinds.ts";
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

const keyOf = (use: ProfileId, tool: OrchestratorId) =>
  stored(`defaults.${tool === firstTool() ? "" : tool + "."}${use}`);

function readDefaults(key: string): Settings | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? launchSettings.parse(JSON.parse(raw)) : undefined;
  } catch {
    return undefined;
  }
}

// What this browser saved for a run without a project.
export const browserDefaults = (use: ProfileId, tool: OrchestratorId) =>
  readDefaults(keyOf(use, tool));

export const saveDefaults = (
  use: ProfileId,
  tool: OrchestratorId,
  settings: Settings,
) => localStorage.setItem(keyOf(use, tool), JSON.stringify(settings));

export const removeDefaults = (use: ProfileId, tool: OrchestratorId) =>
  localStorage.removeItem(keyOf(use, tool));

export const standard: Settings = { provider: "codex" };

// What a new bot starts with: the choices saved for its kind in the project, the
// defaults of this browser, then the standard ones.
export const setupFor = (
  { suggestions }: Pick<Snapshot, "suggestions">,
  { sourceId, kind }: { sourceId: string; kind: KindId },
  orchestrator: OrchestratorId,
): Setup =>
  suggestedFor(suggestions, { sourceId, kind }) ?? {
    ...(usesOf(kind).flatMap(
      (use) => browserDefaults(use, orchestrator) ?? [],
    )[0] ?? standard),
    orchestrator,
  };
