import {
  type Configuration,
  type ConfigurationChange,
  type ConfigurationKey,
  type ConfigurationSettings,
} from "../../shared/schema/configurations.ts";
import {
  type launchSettings,
  type Assignment,
} from "../../shared/schema/launch.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";

export type Side = ConfigurationKey["side"];

export type Settings = ReturnType<typeof launchSettings.parse>;

// Only a saved configuration and a plan name an account.
export type Choices = Omit<ConfigurationSettings, "account"> & {
  account?: string;
};

// What filled the form, and with which choices.
export interface Filled {
  from: "profile" | "all" | "browser" | "standard" | "plan";
  choices: Choices;
}

// The second agent of a comparison has its own.
const standards: Record<Side, Settings> = {
  first: { provider: "codex" },
  second: { provider: "claude" },
};

export const configurationOf = (
  list: Configuration[],
  { sourceId, side, profile }: ConfigurationKey,
) =>
  list.find(
    (c) => c.sourceId === sourceId && c.side === side && c.profile === profile,
  );

// The list after a change that the server accepted.
export function withChange(
  list: Configuration[],
  { settings, ...key }: ConfigurationChange,
): Configuration[] {
  const previous = configurationOf(list, key);
  return [
    ...list.filter((c) => c !== previous),
    ...(settings ? [{ ...key, settings }] : []),
  ];
}

// The first that exists: this profile in the project, all its profiles, the
// defaults of this browser, then the standard choices.
export function fill(
  list: Configuration[],
  {
    sourceId,
    side,
    profile,
  }: { sourceId?: string; side: Side; profile: ProfileId },
  // Only a saved configuration names a tool. The others are for this one.
  {
    orchestrator,
    browser,
  }: { orchestrator: OrchestratorId; browser?: Settings },
): Filled {
  if (sourceId) {
    const own = configurationOf(list, { sourceId, side, profile });
    if (own) return { from: "profile", choices: own.settings };
    const all = configurationOf(list, { sourceId, side, profile: "all" });
    if (all) return { from: "all", choices: all.settings };
  }
  return browser
    ? { from: "browser", choices: { ...browser, orchestrator } }
    : { from: "standard", choices: { ...standards[side], orchestrator } };
}

export const sameSettings = (a: Settings, b: Settings) =>
  a.provider === b.provider &&
  a.model === b.model &&
  a.reasoning === b.reasoning;

// The side that the missing agent of a comparison takes: the one that differs
// from the agent that started, first by its provider.
export function missingSide(
  started: Pick<
    Assignment,
    "orchestrator" | "provider" | "model" | "reasoning"
  >,
  sides: Record<Side, Choices>,
): Side {
  const names = ["first", "second"] as const;
  return (
    names.find((s) => sides[s].provider !== started.provider) ??
    names.find(
      (s) =>
        sides[s].orchestrator !== started.orchestrator ||
        !sameSettings(sides[s], started),
    ) ??
    "first"
  );
}
