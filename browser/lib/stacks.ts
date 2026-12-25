import { repositoryOf } from "../../shared/links.ts";
import { type PR } from "../../shared/schema/pulls.ts";

// One that merges such a branch is a release, not a change to build on.
const longLived = new Set(["main", "master", "develop"]);

// The pull request to merge before this one. A fork can use the same branch name.
export const below = (pr: PR, prs: PR[]) =>
  prs.find(
    (p) =>
      p.branch === pr.baseRefName &&
      !longLived.has(p.branch) &&
      p.isCrossRepository === false &&
      p.url !== pr.url &&
      repositoryOf(p.url) === repositoryOf(pr.url),
  );

export const above = (pr: PR, prs: PR[]) =>
  prs.filter((p) => below(p, prs)?.url === pr.url);

// Every pull request once, in groups that are in merge order.
export function stacks(prs: PR[]): PR[][] {
  const parents = new Map(prs.map((pr) => [pr, below(pr, prs)]));
  const placed = new Set<PR>();
  const place = (pr: PR): PR[] => {
    if (placed.has(pr)) return [];
    placed.add(pr);
    return [pr, ...prs.filter((p) => parents.get(p) === pr).flatMap(place)];
  };
  // Branches can form a circle, so a pull request already passed is the first.
  const first = (pr: PR, passed = new Set([pr])): PR => {
    const parent = parents.get(pr);
    return !parent || passed.has(parent)
      ? pr
      : first(parent, passed.add(parent));
  };
  return prs.flatMap((pr) => (placed.has(pr) ? [] : [place(first(pr))]));
}
