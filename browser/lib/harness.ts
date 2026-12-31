import { useMutation, useQuery } from "@tanstack/react-query";
import { changedBy, withHarness } from "../../shared/harness.ts";
import { type ComputerId } from "../../shared/places.ts";
import {
  harness as harnessSchema,
  harnessCheck,
  isOwnPlugin,
  pluginList,
  pluginName,
  skillName,
  type Harness,
  type HarnessCheck,
  type HarnessRequest,
  type HarnessUse,
} from "../../shared/schema/harness.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { holding } from "./client.ts";
import { read, send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { replaceSnapshot } from "./replace.ts";

// What each tool of the setting is called.
export const pluginTools = { claude: "Claude Code", codex: "Codex" } as const;

export type PluginTool = keyof typeof pluginTools;

export const useNames: Record<HarnessUse, string> = {
  build: "Write the code",
  design: "Design",
  challenge: "Challenge",
  performance: "Improve performance",
};

// The plugins of this computer. The owner can also write a name, so a failure stops nothing.
export const usePlugins = (enabled: boolean) =>
  useQuery({
    enabled,
    queryKey: ["plugins"],
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) =>
      read("/api/harness/plugins", pluginList, {
        signal,
        failure: "Cannot load the plugins.",
      }),
  });

// What the owner writes. An empty name is Ducky's instructions.
export type Draft = {
  plugins: Record<PluginTool, string>;
  uses: Record<HarnessUse, { skill: string; note: string }>;
};

type CustomHarness = Extract<Harness, { kind: "custom" }>;

export function draftOf(harness: Harness): Draft {
  const { plugins = {}, uses = {} }: Partial<CustomHarness> =
    harness.kind === "custom" ? harness : {};
  const use = (id: HarnessUse) => ({
    skill: uses[id]?.skill ?? "",
    note: uses[id]?.note ?? "",
  });
  return {
    plugins: { claude: plugins.claude ?? "", codex: plugins.codex ?? "" },
    uses: {
      ...{ build: use("build"), design: use("design") },
      ...{ challenge: use("challenge"), performance: use("performance") },
    },
  };
}

const wrongName = "Use only letters, numbers, “-”, “_” and “.” in a name.";

// What to save, or what to correct first.
export function harnessIn({
  plugins,
  uses,
}: Draft): { harness: Harness } | { problem: string } {
  const given = Object.values(plugins).filter((name) => name);
  if (!given.length) return { problem: "Choose a plugin for one tool." };
  if (given.some(isOwnPlugin))
    return { problem: "This plugin is for your own conversations." };
  const skills = Object.values(uses).flatMap(({ skill }) => skill || []);
  if (
    given.some((name) => !pluginName.safeParse(name).success) ||
    skills.some((name) => !skillName.safeParse(name).success)
  )
    return { problem: wrongName };
  const { data } = harnessSchema.safeParse({
    kind: "custom",
    plugins: Object.fromEntries(
      Object.entries(plugins).filter(([, name]) => name),
    ),
    uses: Object.fromEntries(
      Object.entries(uses).flatMap(([id, { note, skill }]) =>
        skill
          ? [[id, { skill, ...(note.trim() && { note: note.trim() }) }]]
          : [],
      ),
    ),
  });
  return data
    ? { harness: data }
    : { problem: "Shorten the sentences, and write each one on one line." };
}

// The projects whose bots start with something else after this change.
export const changedProjects = (
  data: Snapshot,
  place: string,
  harness: Harness | null,
) =>
  changedBy(
    (data.sources ?? []).map((s) => s.id),
    data,
    place,
    harness,
  );

export function useSaveHarness(place: string, done: () => void) {
  const { refresh } = useDucky();
  return useMutation({
    mutationKey: holding("harness " + place),
    mutationFn: ({ harness, named }: Omit<HarnessRequest, "place">) =>
      send("/api/harness", {
        ...{ place, harness },
        ...(isTeamId(place) && { named }),
      } satisfies HarnessRequest),
    onSuccess(_, { harness }) {
      replaceSnapshot((old) => ({
        ...old,
        harnesses: withHarness(old.harnesses, place, harness),
      }));
      done();
    },
    onSettled: () => void refresh(),
  });
}

export type Checked = Pick<
  LaunchRequest,
  "account" | "orchestrator" | "profile" | "provider"
> & { sourceId: string; computer?: ComputerId };

// Whether this start has the plugin of its harness, where it runs.
export const checkQuery = (start: Checked | undefined) => {
  const { account, computer, orchestrator, profile, provider, sourceId } =
    start ?? ({} as Partial<Checked>);
  const asked = {
    account,
    computer,
    orchestrator,
    profile,
    provider,
    sourceId,
  };
  return {
    enabled: !!start,
    queryKey: ["harness", asked],
    retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }): Promise<HarnessCheck> =>
      read(
        "/api/harness/check?" +
          new URLSearchParams(
            Object.entries(asked).filter((e): e is [string, string] => !!e[1]),
          ),
        harnessCheck,
        { signal, failure: "Ducky could not check the plugin. Try again." },
      ),
  };
};
