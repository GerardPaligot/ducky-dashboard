// What a new bot starts with, on the page and in the command.
import { freeName } from "./bot-names.ts";
import { botsOf, suggestedFor } from "./bots.ts";
import { assistant, chiefOfStaff } from "./chat.ts";
import { type Bot, type Suggestion } from "./schema/bots.ts";
import { kindOf, usesOf, type KindId } from "./schema/kinds.ts";
import { type launchSettings } from "./schema/launch.ts";
import { pictures, type Picture } from "./schema/pictures.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type OrchestratorId } from "./schema/tools.ts";
import { type Setup } from "./start-build.ts";
import { type z } from "zod";

export type Settings = z.infer<typeof launchSettings>;

export const standard: Settings = { provider: "codex" };

// The choices saved for its kind in the project, those that `saved` has, then the standard
// ones.
export const firstSettings = (
  suggestions: Suggestion[] | undefined,
  { kind, sourceId }: { sourceId: string; kind: KindId },
  orchestrator: OrchestratorId,
  saved: (use: ProfileId) => Settings | undefined = () => undefined,
): Setup =>
  suggestedFor(suggestions, { sourceId, kind }) ?? {
    ...(usesOf(kind).flatMap((use) => saved(use) ?? [])[0] ?? standard),
    orchestrator,
  };

// What the first bot of a kind is told, where that helps a new project.
const firsts: Partial<Record<KindId, string>> = {
  assistant: assistant.instructions,
  chief: chiefOfStaff.instructions,
};

// A name and a picture that no other bot of the project has.
export function firstLook(bots: Bot[], sourceId: string, kind: KindId) {
  const usual: { firstName: string; picture: Picture } = kindOf(kind);
  const others = botsOf(bots, sourceId);
  const free = [usual.picture, ...pictures].find(
    (p) => !others.some((b) => b.picture === p),
  );
  return {
    name: freeName(
      usual.firstName,
      others.map((b) => b.name),
    ),
    picture: free ?? usual.picture,
    instructions: others.some((b) => b.kind === kind)
      ? ""
      : (firsts[kind] ?? ""),
  };
}
