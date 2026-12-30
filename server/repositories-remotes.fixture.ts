import { longLived } from "../shared/links.ts";
import { mergeInside } from "./git-joins.ts";
import { notItsBranch } from "./git-remotes.ts";
import { type Git } from "./git.ts";
import {
  type Commit,
  failed,
  heads,
  type Objects,
  remotes,
  type Repository,
} from "./repositories-parts.fixture.ts";

// The part of the repository in memory that asks origin, and says where a branch goes there.

export const createRemotes = ({
  ask,
  commitOf,
  copyObjects,
  fetchBranch,
  find,
  history,
  remoteOf,
}: {
  ask<T>(name: string, cwd: string, answer: () => T): Promise<T>;
  commitOf(objects: Objects, id: string): Commit;
  copyObjects(from: Objects, to: Objects): void;
  fetchBranch(cwd: string, branch: string): void;
  find(cwd: string): { repo: Repository };
  history(objects: Objects, ...starts: string[]): Set<string>;
  remoteOf(cwd: string): { repo: Repository; remote: Repository };
}): Pick<
  Git,
  | "fetchBranch"
  | "follow"
  | "pushOver"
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
  pushOver: (cwd, { branch, from, onto, to }) =>
    ask("pushOver", cwd, () => {
      const { repo } = find(cwd);
      if (!from || longLived.has(branch) || branch === repo.fallback)
        throw Error(notItsBranch);
      const before = history(repo, onto);
      for (const id of history(repo, to))
        if (!before.has(id) && commitOf(repo, id).parents.length > 1)
          throw Error(mergeInside);
      const { remote } = remoteOf(cwd);
      const at = remote.refs.get(heads + branch);
      // Git asks for no lease when there is nothing to push.
      if (at !== to && at !== from) throw failed(1);
      copyObjects(repo, remote);
      remote.refs.set(heads + branch, to);
      repo.refs.set(remotes + branch, to);
    }),
  follow: (cwd, local, remote) =>
    ask("follow", cwd, () => void find(cwd).repo.upstreams.set(local, remote)),
  unfollow: (cwd, local) =>
    ask("unfollow", cwd, () => {
      const { upstreams } = find(cwd).repo;
      if (upstreams.get(local) !== local) upstreams.delete(local);
    }),
});
