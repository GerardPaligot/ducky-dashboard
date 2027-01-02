import {
  harness as schema,
  type ChosenSkill,
  type Harness,
  type HarnessUse,
  type SavedHarness,
} from "./schema/harness.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { teamId, type Following } from "./schema/team.ts";
import { type Provider } from "./schema/tools.ts";

export type Harnesses = {
  harnesses?: SavedHarness[];
  follows?: Pick<Following, "sourceId" | "team">[];
};

// The server reads its tables each time, and the page its snapshot, so each side has its own.
let read: () => Harnesses = () => ({});

// Replaces how to read them.
export const setHarnesses = (how: () => Harnesses) => {
  read = how;
};

// What it reads now, for a caller that asks many times.
export const readHarnesses = () => read();

// Runs this with the harnesses of other places, such as those after a change that is not saved.
export function withPlaces<T>(places: Harnesses, run: () => T): T {
  const before = read;
  read = () => places;
  try {
    return run();
  } finally {
    read = before;
  }
}

const ducky: Harness = { kind: "ducky" };

// The one of a project or of a team: its own, else the one of the team that it follows, else the
// one of the first team, also after the owner deleted that team.
export function harnessOf(
  place: string,
  { harnesses = [], follows = [] }: Harnesses = read(),
): Harness {
  const of = (id?: string) => harnesses.find((h) => h.place === id)?.harness;
  return (
    of(place) ??
    of(follows.find((f) => f.sourceId === place)?.team) ??
    of(teamId) ??
    ducky
  );
}

// The schema gives the fields of both in the same order.
export const sameHarness = (a: Harness, b: Harness) => {
  const [one, other] = [a, b].map((h) => JSON.stringify(schema.parse(h)));
  return one === other;
};

// With this one at a place. `null` leaves the place without its own.
export const withHarness = (
  harnesses: SavedHarness[] = [],
  place: string,
  harness: Harness | null,
): SavedHarness[] => [
  ...harnesses.filter((h) => h.place !== place),
  ...(harness ? [{ place, harness }] : []),
];

// The projects whose bots start with something else after this change.
export const changedBy = (
  projects: string[],
  before: Harnesses,
  place: string,
  harness: Harness | null,
) => {
  const after = {
    ...before,
    harnesses: withHarness(before.harnesses, place, harness),
  };
  return projects.filter(
    (id) => !sameHarness(harnessOf(id, before), harnessOf(id, after)),
  );
};

export const duckyInstructions = "Ducky's instructions";

// In a sentence.
export const harnessName = (harness: Harness) =>
  harness.kind === "ducky"
    ? duckyInstructions
    : `Custom, with ${[...new Set(Object.values(harness.plugins))].join(" and ")}`;

const uses: Partial<Record<ProfileId, HarnessUse>> = {
  auto: "build",
  architect: "design",
  challenger: "challenge",
  "own-writer": "build",
  "perf-improver": "performance",
};

// What a use is for the harness. Undefined for one that never starts with a skill.
export const useOf = (profile: ProfileId): HarnessUse | undefined =>
  uses[profile];

// The skill of a use with this tool, and its plugin. Undefined when Ducky's instructions count.
export function chosenIn(
  harness: Harness,
  profile: ProfileId,
  provider: Provider,
): (ChosenSkill & { plugin: string }) | undefined {
  const use = useOf(profile);
  if (harness.kind === "ducky" || !use) return;
  const plugin =
    provider === "claude" || provider === "codex"
      ? harness.plugins[provider]
      : undefined;
  const chosen = harness.uses[use];
  return plugin && chosen ? { ...chosen, plugin } : undefined;
}

// The skill that a prompt starts, as "plugin:skill". The prompt is the only record of it.
export const skillIn = (prompt?: string) =>
  prompt?.match(/^[/$]([\w.-]+:[\w.-]+)(?= )/)?.[1];

// Whether a path or a link leads to the plugin of the owner: to the file of its skill, in any
// way to write the path, or to the plugin itself.
function leadsToOwnPlugin(target: string) {
  if (/plugin:\/\/ducky@/i.test(target)) return true;
  const at = target.search(/(?:^|[/"(\s])ducky\//i);
  return at >= 0 && /SKILL\.md/i.test(target.slice(at));
}

// A message that names the plugin of the owner would load it in a bot. Codex looks for
// `$ducky:` and for a link such as `[$name](path)` or `[@name](plugin://…)` anywhere. Claude
// Code looks for `/ducky` at the start, and for `@path`. A space prevents each of them. A link
// without its end counts too, so that a long text with many of them takes no time.
export const withoutOwnPlugin = (prompt: string) =>
  prompt
    .replace(/\$(?=ducky:)/gi, "$ ")
    .replace(/^(\s*)\/(?=ducky(?:[:\s]|$))/i, "$1/ ")
    .replace(/\[[$@][^[\]]*\]\s*\([^)]*(?:\)|$)/g, (link) =>
      leadsToOwnPlugin(link) ? link.replace(/\[([$@])/g, "[$1 ") : link,
    )
    .replace(/@(?:"[^"]*"|\S+)/g, (path) =>
      leadsToOwnPlugin(path.slice(1)) ? path.replace(/@(?=\S)/g, "@ ") : path,
    );
