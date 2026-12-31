import { timed } from "../../server/refresh-log.ts";
import { z } from "zod";
import { byKey, quietly, type Late } from "../../server/sources/cache.ts";
import {
  readBranch as fetchBranch,
  readPublished as fetchPublished,
} from "./api.ts";
import { isRepository } from "./index.ts";
import { type Branch, type Push } from "../../server/sources/roles.ts";
import { type Pace } from "../../server/sources/pace.ts";
import { type Read } from "../../server/sources/run.ts";

export function createBranches(
  read: Read,
  pace: Pick<Pace, "rest"> = { rest: () => 0 },
) {
  // Neither part can contain a space.
  const branches = byKey(
    (key) => {
      const [repository, branch, commit] = key.split(" ");
      return timed("pull requests", () =>
        fetchBranch(read, repository, branch, commit),
      );
    },
    60,
    undefined,
    1024,
    (key, _, readAt) => pace.rest(key.split(" ", 1)[0], readAt, "step"),
  );
  const branchLists = byKey(
    async (key) => {
      // Neither part can contain a colon.
      const [repository, branch] = key.split(":");
      const rows = z
        .array(z.object({ url: z.string(), isCrossRepository: z.boolean() }))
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
    1024,
    (key, _, readAt) => pace.rest(key.split(":", 1)[0], readAt, "step"),
  );
  // The URLs of the open pull requests from a branch, whoever opened them.
  const readBranchPRs = async (
    repository: string,
    branch: string,
    late: Late | "fresh" = quietly,
  ): Promise<string[]> => {
    if (!isRepository(repository)) return [];
    const key = repository + ":" + branch;
    if (late !== "fresh") return branchLists(key, late);
    branchLists.forget(key);
    return branchLists(key);
  };
  // Whether GitHub has this commit, and the open pull request of the branch.
  // "fresh" is for a decision that must not rest on an old answer.
  function readBranch(
    repository: string,
    branch: string,
    commit: string,
    late: Late | "fresh" = quietly,
  ): Promise<Branch> {
    const key = [repository, branch, commit].join(" ");
    if (late !== "fresh") return branches(key, late);
    branches.forget(key);
    return branches(key);
  }
  return {
    // After a merge, which can also delete the branch.
    outdateBranches(repository: string) {
      const name = repository.toLowerCase();
      const matches = (key: string) =>
        [name + " ", name + ":"].some((start) =>
          key.toLowerCase().startsWith(start),
        );
      branches.outdate(matches);
      branchLists.outdate(matches);
    },
    readBranchPRs,
    readBranch,
    readPublished: (
      repository: string,
      wanted: { heads: string[]; branches: string[]; pushes: Push[] },
    ) => fetchPublished(read, repository, wanted),
  };
}
