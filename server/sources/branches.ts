import { z } from "zod";
import { byKey, remember, type Cached } from "./cache.ts";
import {
  readBranch as fetchBranch,
  readPublished as fetchPublished,
  pullRequest,
  validRepository,
  type Branch,
  type Push,
} from "./github.ts";
import { type Read } from "./run.ts";

export function createBranches(read: Read) {
  const branches = new Map<string, Cached<Branch>>();
  const branchLists = byKey(
    async (key) => {
      // Neither part can contain a colon.
      const [repository, branch] = key.split(":");
      const rows = z
        .array(pullRequest.pick({ url: true, isCrossRepository: true }))
        .parse(
          await read("gh", [
            "pr",
            "list",
            "--repo",
            repository,
            "--head",
            branch,
            "--state",
            "open",
            "--json",
            "url,isCrossRepository",
          ]),
        );
      return rows
        .filter((row) => row.isCrossRepository === false)
        .map((row) => row.url);
    },
    300,
    undefined,
    256,
  );
  // The URLs of the open pull requests from a branch, whoever opened them.
  const readBranchPRs = async (
    repository: string,
    branch: string,
  ): Promise<string[]> =>
    validRepository(repository) ? branchLists(repository + ":" + branch) : [];
  // Whether GitHub has this commit, and the open pull request of the branch.
  // `fresh` is for a decision that must not rest on an old answer.
  function readBranch(
    repository: string,
    branch: string,
    commit: string,
    fresh = false,
  ): Promise<Branch> {
    const now = Date.now();
    for (const [key, entry] of branches)
      if (entry.expires <= now) branches.delete(key);
    const key = [repository, branch, commit].join(" ");
    const known = fresh ? undefined : branches.get(key);
    if (known) return known.value;
    const value = fetchBranch(read, repository, branch, commit);
    branches.set(key, remember(value, 60));
    return value;
  }
  return {
    readBranchPRs,
    readBranch,
    readPublished: (
      repository: string,
      wanted: { heads: string[]; branches: string[]; pushes: Push[] },
    ) => fetchPublished(read, repository, wanted),
  };
}
