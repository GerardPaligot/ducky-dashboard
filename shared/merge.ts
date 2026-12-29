import { codeName } from "../services/index.ts";
import { type PR } from "./schema/pulls.ts";

const ciReasons = {
  failed: "CI failed",
  pending: "CI is running",
  unknown: "Ducky cannot tell if its CI passed",
};

const stateReasons = {
  approval: "Needs an approval",
  blocked: "A rule of the repository blocks it",
  behind: "Its branch is behind its base branch",
  leftover: `Its base branch was already merged. Change the base branch on ${codeName()}`,
  queue: `Its base branch uses a merge queue. Merge it on ${codeName()}`,
  unknown: `${codeName()} is still checking it`,
};

// Whether this reason can end without anybody, or Ducky could not read enough.
export const willPass = ({ mine }: Pick<PR, "mine">, refusal: string) =>
  mine === undefined ||
  refusal === ciReasons.pending ||
  refusal === stateReasons.unknown;

// Why Ducky does not merge a pull request, or nothing when it can. `first` is the
// one to merge before it in its stack.
export function mergeRefusal(
  pr: PR,
  first?: Pick<PR, "number">,
): string | undefined {
  if (!pr.mine) return "Ducky only merges your own pull requests";
  if (pr.draft) return "It is a draft";
  if (pr.conflicts) return "It has conflicts";
  if (pr.review === "changes") return "Changes requested";
  if (!pr.ci) return "It has no CI";
  if (pr.ci !== "passed") return ciReasons[pr.ci];
  if (first) return `Merge #${first.number} first`;
  const state = pr.mergeState ?? "unknown";
  return state === "allowed" ? undefined : stateReasons[state];
}
