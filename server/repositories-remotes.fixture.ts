import { type Git } from "./git.ts";
import { heads, type Repository } from "./repositories-parts.fixture.ts";

// The part of the repository in memory that asks origin, and says where a branch goes there.

export const createRemotes = ({
  ask,
  fetchBranch,
  find,
  remoteOf,
}: {
  ask<T>(name: string, cwd: string, answer: () => T): Promise<T>;
  fetchBranch(cwd: string, branch: string): void;
  find(cwd: string): { repo: Repository };
  remoteOf(cwd: string): { repo: Repository; remote: Repository };
}): Pick<
  Git,
  | "fetchBranch"
  | "follow"
  | "refreshBranch"
  | "remoteBranches"
  | "remoteDefault"
  | "unfollow"
> => ({
  remoteDefault: (cwd) =>
    ask("remoteDefault", cwd, () => {
      const { head } = remoteOf(cwd).remote.places[0];
      return "branch" in head ? head.branch : undefined;
    }),
  remoteBranches: (cwd) =>
    ask("remoteBranches", cwd, () => {
      const { refs } = remoteOf(cwd).remote;
      return new Map(
        [...refs]
          .filter(([ref]) => ref.startsWith(heads))
          .map(([ref, commit]) => [ref.slice(heads.length), commit] as const)
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      );
    }),
  fetchBranch: (cwd, branch) =>
    ask("fetchBranch", cwd, () => fetchBranch(cwd, branch)),
  refreshBranch: (cwd, branch) =>
    ask("refreshBranch", cwd, () => fetchBranch(cwd, branch)),
  follow: (cwd, local, remote) =>
    ask("follow", cwd, () => void find(cwd).repo.upstreams.set(local, remote)),
  unfollow: (cwd, local) =>
    ask("unfollow", cwd, () => {
      const { upstreams } = find(cwd).repo;
      if (upstreams.get(local) !== local) upstreams.delete(local);
    }),
});
