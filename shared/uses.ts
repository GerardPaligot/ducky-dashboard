import { evaluatesIdea } from "./evaluations.ts";
import { designs } from "./designs.ts";
import { canFixFeedback } from "./launch.ts";
import { kinds, usesAt, type KindId, type Place } from "./schema/kinds.ts";
import { profileOf, type ProfileId } from "./schema/profiles.ts";
import { type PR } from "./schema/pulls.ts";
import { refusesFork } from "./testing.ts";

// What a bot of this kind can do here, the most useful first.
export const usesHere = (
  kind: KindId,
  // A run outside a project keeps no answer.
  place: Place | "outside",
  // The pull request, once Ducky found it. What it refuses is not offered.
  pr?: PR,
) =>
  usesAt(kind, place === "outside" ? "task" : place).filter(
    (use) =>
      !(place === "outside" && evaluatesIdea(use)) &&
      (!pr ||
        (!refusesFork(use, pr) &&
          (!profileOf(use).edits || canFixFeedback(pr)))),
  );

// What an agent without a project can do, with or without a bot.
export const outsideUses = [
  ...new Set(kinds.flatMap((k) => usesHere(k.id, "outside"))),
];

// On a task, the switch of the form starts a design.
export const withoutDesign = (uses: readonly ProfileId[]) =>
  uses.filter((use) => !designs(use));

// These help only in one state of a pull request.
const needed: Partial<Record<ProfileId, (pr: PR) => boolean>> = {
  "conflict-fixer": (pr) => !!pr.conflicts,
  "ci-fixer": (pr) => pr.ci === "failed",
};

// The use that the form selects.
export const mostUseful = (
  uses: readonly ProfileId[],
  pr?: PR,
): ProfileId | undefined =>
  uses.find((use) => !pr || (needed[use]?.(pr) ?? true)) ?? uses[0];
