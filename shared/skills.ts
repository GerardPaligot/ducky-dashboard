import { chosenIn, harnessOf, type Harnesses } from "./harness.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type Provider } from "./schema/tools.ts";

// How each tool that has skills starts one.
const marks = new Map<Provider, string>([
  ["claude", "/"],
  ["codex", "$"],
]);

type Opening =
  // Without a skill, the instructions of Ducky say how to work.
  | { kind: "none" }
  // `note` is the sentence of the owner that goes with the skill.
  | { kind: "skill"; text: string; note?: string };

// How the first message of a use begins with this tool, in this project or team.
export function openingOf(
  profile: ProfileId,
  provider: Provider,
  sourceId: string,
  harnesses?: Harnesses,
): Opening {
  const chosen = chosenIn(harnessOf(sourceId, harnesses), profile, provider);
  const mark = marks.get(provider);
  if (!chosen || !mark) return { kind: "none" };
  const { note, plugin, skill } = chosen;
  return {
    ...{ kind: "skill", text: `${mark}${plugin}:${skill}` },
    ...(note && { note }),
  };
}
