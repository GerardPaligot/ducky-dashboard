import {
  codeServices,
  crashServices,
  taskServices,
} from "../../services/index.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

// The name of each notice, by its place in the errors.
export const sources: Record<string, string> = {
  ...orchestratorNames,
  ...Object.fromEntries(taskServices().map((s) => [s.errors, s.label])),
  ...Object.fromEntries(
    codeServices().flatMap((s) => [
      [s.errors, s.name],
      [s.account, s.name + " account"],
    ]),
  ),
  findings: "Robot comments",
  health: "Checks of the default branch",
  ...Object.fromEntries(crashServices().map((s) => [s.errors, s.name])),
  screenshots: "Images of tests",
  backup: "Database backup",
};

// The places of the notices about the pull requests.
export const codePlaces = () => codeServices().map((s) => s.errors);

// An empty list is no proof that nothing exists when its source has a notice. The
// notice can also be about a part of the source, or a list that was cut.
export function emptyLabel(
  text: string,
  { errors }: Snapshot,
  ...from: string[]
) {
  const unread = from.filter((id) => errors[id]).map((id) => sources[id]);
  return unread.length
    ? `Ducky could not read everything from ${unread.join(" and ")}.`
    : text;
}

export const reviewLabel = {
  approved: "Approved",
  changes: "Changes requested",
  requested: "Requested",
  pending: "Pending",
  unknown: "No review",
};

// Empty when every comment is resolved.
export const unresolvedLabel = ({ unresolved }: PR) =>
  unresolved === undefined
    ? "Comments not read"
    : unresolved > 0
      ? `${unresolved} unresolved comment${unresolved > 1 ? "s" : ""}`
      : "";
