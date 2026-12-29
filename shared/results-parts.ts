// The findings of a reviewer by their part, for what each reviewer brings.
import { allParts, type Part } from "./schema/parts.ts";
import { type ResultFinding } from "./schema/results.ts";

// The findings of each part, then those without one. Empty when none has a part, as for every
// other bot and for what an Architect found before the parts.
export function byPart(
  comments: ResultFinding[],
): { part?: Part; comments: ResultFinding[] }[] {
  if (!comments.some((f) => f.part)) return [];
  return [...allParts, undefined].flatMap((part) => {
    const own = comments.filter((f) => f.part === part);
    return own.length ? [{ part, comments: own }] : [];
  });
}
