import { timed } from "../../server/refresh-log.ts";
import {
  byKey,
  gathered,
  quietly,
  together,
  type Late,
} from "../../server/sources/cache.ts";
import { readBranches, readPublished as fetchPublished } from "./api.ts";
import { isRepository } from "./index.ts";
import { type Branch, type Push } from "../../server/sources/roles.ts";
import { type Pace } from "../../server/sources/pace.ts";
import { type Read } from "../../server/sources/run.ts";
import { type createOutcomes } from "./outcomes.ts";

export function createBranches(
  read: Read,
  // The open pull requests of a branch come with what became of others.
  branchLists: ReturnType<typeof createOutcomes>["openLists"],
  pace: Pick<Pace, "rest"> = { rest: () => 0 },
) {
  // The commits that are wanted together share a call.
  const ask = gathered(
    async (
      repository: string,
      wanted: { branch: string; commit: string }[],
    ) => {
      const found = await readBranches(read, repository, wanted);
      return (item) => found[wanted.indexOf(item)];
    },
    40,
  );
  // Neither part can contain a space.
  const branches = byKey(
    async (key) => {
      const [repository, branch, commit] = key.split(" ");
      const { pulls, pushed } = await timed("pull requests", () =>
        ask(repository, { branch, commit }),
      );
      return { prNumber: pulls[0]?.number, pushed };
    },
    60,
    undefined,
    1024,
    (key, _, readAt) => pace.rest(key.split(" ", 1)[0], readAt, "step"),
    together((key) => key.split(" ", 1)[0].toLowerCase()),
  );
  // The URLs of the open pull requests from a branch, whoever opened them.
  const readBranchPRs = async (
    repository: string,
    branch: string,
    late: Late = quietly,
  ): Promise<string[]> =>
    isRepository(repository)
      ? branchLists(repository + ":" + branch, late)
      : [];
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
