import { repositoryOf } from "../../shared/links.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { sourceProblem, type Entry } from "../../shared/state/work.ts";

// The projects where a run can start whose task belongs to none of them. For a pull request,
// only those with its repository.
export function placesFor(entry: Entry, { sources = [] }: Snapshot) {
  if (entry.kind !== "PR") return sources;
  const repository = repositoryOf(entry.value.url);
  return sources.filter((s) => s.repository?.toLowerCase() === repository);
}

// Why such a run cannot start now.
export function placesProblem(entry: Entry, data: Snapshot) {
  if (!data.sources?.length) return "Add a project first.";
  const [first, ...more] = placesFor(entry, data);
  if (!first) return "Add the project of this pull request first.";
  return more.every(sourceProblem) ? sourceProblem(first) : undefined;
}
