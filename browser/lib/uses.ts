import { evaluatesIdea } from "../../shared/evaluations.ts";
import { designs } from "../../shared/designs.ts";
import { canFixFeedback } from "../../shared/launch.ts";
import { usesAt, type KindId, type Place } from "../../shared/schema/kinds.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { refusesFork } from "../../shared/testing.ts";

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
