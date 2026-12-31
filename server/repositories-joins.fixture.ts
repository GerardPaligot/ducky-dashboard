import { dirname } from "node:path";
import { mergeInside, pushRef, startRef } from "./git-joins.ts";
import { type Git } from "./git.ts";
import {
  byName,
  type Commit,
  type Entry,
  failed,
  later,
  type Objects,
  type Repository,
  same,
  sha,
  type Tree,
  unknown,
} from "./repositories-parts.fixture.ts";

// The part of the repository in memory that puts the work of several tasks together. It
// merges whole files: two different changes of one file are a conflict.

type Found = { repo: Repository };

export function createJoins<F extends Found>({
  advance,
  ask,
  commitOf,
  countLines,
  detach,
  find,
  history,
  idOf,
  keepTree,
  others,
  treeOf,
}: {
  // Moves the branch of a worktree to this commit, with its files.
  advance(cwd: string, id: string, keep?: true): void;
  // Leaves the branch where it is.
  detach(cwd: string, id: string): void;
  ask<T>(name: string, cwd: string, answer: () => T): Promise<T>;
  commitOf(objects: Objects, id: string): Commit;
  countLines(
    repo: Repository,
    was?: Entry,
    now?: Entry,
  ): { added?: number; removed?: number };
  find(cwd: string): F;
  history(objects: Objects, ...starts: string[]): Set<string>;
  idOf(found: F, name: string): string;
  keepTree(objects: Objects, tree: Tree): string;
  // The files that Git does not follow.
  others(cwd: string): { found: { path: string; ignored?: boolean }[] };
  treeOf(objects: Objects, commit: string): Tree;
}) {
  let made = 0;

  // The commits between two, the latest first, with a parent after each one.
  function between(found: F, from: string, to: string) {
    const [a, b] = [from, to].map((name) => idOf(found, name));
    const before = history(found.repo, a);
    return [...history(found.repo, b)].filter((id) => !before.has(id));
  }
  const inLine = (found: F, from: string, to: string) => {
    const ids = between(found, from, to);
    if (ids.some((id) => commitOf(found.repo, id).parents.length > 1))
      unknown("the order of the commits of a merge");
    return ids;
  };

  function joined(repo: Repository, base: string, a: string, b: string) {
    const [old, ours, theirs] = [base, a, b].map((c) => treeOf(repo, c));
    const merged: Tree = new Map();
    const paths: string[] = [];
    for (const path of new Set([
      ...[...old.keys(), ...ours.keys(), ...theirs.keys()],
    ])) {
      const [o, x, y] = [old, ours, theirs].map((tree) => tree.get(path));
      if (!same(x, y) && !same(o, x) && !same(o, y)) paths.push(path);
      const entry = same(o, x) ? y : x;
      if (entry) merged.set(path, entry);
    }
    for (const path of merged.keys())
      for (let dir = dirname(path); dir !== "."; dir = dirname(dir))
        if (merged.has(dir)) unknown("a file that is also a folder");
    return { tree: keepTree(repo, merged), paths: paths.sort(byName) };
  }

  const keep = (repo: Repository, commit: Commit) => {
    const id = sha("join", JSON.stringify(commit), String(++made));
    repo.commits.set(id, commit);
    return id;
  };
  const clean = ({ paths, tree }: ReturnType<typeof joined>) => {
    if (paths.length) throw Error("conflict in " + paths.join(", "));
    return tree;
  };
  // Two merged branches give several common commits. Git merges these first.
  function baseOf(repo: Repository, a: string, b: string): string {
    const inA = history(repo, a);
    const common = [...history(repo, b)].filter((id) => inA.has(id));
    const best = common.filter(
      (id) => !common.some((c) => c !== id && history(repo, c).has(id)),
    );
    if (!best.length) unknown("a merge without a common commit");
    return best.reduce((one, two) => {
      const { paths, tree } = joined(repo, baseOf(repo, one, two), one, two);
      if (paths.length) unknown("a merge whose common commits conflict");
      return keep(repo, { tree, parents: [one, two], at: 1 });
    });
  }

  const hasMerges = (found: F, from: string, to: string) =>
    between(found, from, to).some(
      (id) => commitOf(found.repo, id).parents.length > 1,
    );

  // Without a commit whose changes are there already. One that is there already keeps its ID,
  // except with `anew`, as in a rebase of the code service.
  function replayed(
    found: F,
    {
      anew,
      head,
      onto,
      start,
    }: { start: string; head: string; onto: string; anew?: true },
  ):
    | { commit: string; conflicts?: undefined }
    | { conflicts: string[]; commit?: undefined } {
    const { repo } = found;
    let at = idOf(found, onto);
    for (const id of inLine(found, start, head).reverse()) {
      const { parents, ...commit } = commitOf(repo, id);
      if (!anew && parents[0] === at) {
        at = id;
        continue;
      }
      const { paths, tree } = joined(repo, parents[0], at, id);
      if (paths.length) return { conflicts: paths };
      const isEmpty = commit.tree === commitOf(repo, parents[0]).tree;
      if (tree !== commitOf(repo, at).tree || isEmpty)
        at = keep(repo, { ...commit, tree, parents: [at] });
    }
    return { commit: at };
  }

  // Every author has the same address there.
  const markOf = ({ at, message = "" }: Commit) =>
    [at, "t@example.com", message.split("\n")[0]].join("\0");

  const answers = {
    commitsBetween: (cwd, from, to) =>
      ask("commitsBetween", cwd, () => {
        const found = find(cwd);
        return inLine(found, from, to).map((id) => ({
          id,
          title: (commitOf(found.repo, id).message ?? "").split("\n")[0],
        }));
      }),
    sizeOf: (cwd, commit) =>
      ask("sizeOf", cwd, () => {
        const found = find(cwd);
        const { repo } = found;
        const id = idOf(found, commit);
        const [parent] = commitOf(repo, id).parents;
        const now = treeOf(repo, id);
        const old: Tree = parent ? treeOf(repo, parent) : new Map();
        const sizes = [...new Set([...old.keys(), ...now.keys()])]
          .filter((path) => !same(old.get(path), now.get(path)))
          .map((path) => countLines(repo, old.get(path), now.get(path)));
        return {
          id,
          lines: sizes.reduce(
            (sum, { added = 0, removed = 0 }) => sum + added + removed,
            0,
          ),
        };
      }),
    tryJoin: (cwd, ours, theirs, base) =>
      ask("tryJoin", cwd, () => {
        const found = find(cwd);
        // This command has the code of a conflict for a commit that is not there too.
        const known = (name: string) => {
          try {
            return idOf(found, name);
          } catch {
            throw failed(1);
          }
        };
        const [a, b] = [ours, theirs].map(known);
        const from = base ? known(base) : baseOf(found.repo, a, b);
        return joined(found.repo, from, a, b);
      }),
    commitJoin: (cwd, tree, parents) =>
      ask("commitJoin", cwd, () => {
        const found = find(cwd);
        // Git also takes a commit for its files.
        const files = found.repo.trees.has(tree)
          ? tree
          : commitOf(found.repo, idOf(found, tree)).tree;
        return keep(found.repo, {
          ...{ tree: files, at: later() },
          parents: parents.map((name) => idOf(found, name)),
          message: "Start from the code of earlier tasks",
        });
      }),
    keepCommit: (cwd, id, commit) =>
      ask("keepCommit", cwd, () => {
        const found = find(cwd);
        found.repo.refs.set(startRef(id), idOf(found, commit));
      }),
    dropCommit: (cwd, id) =>
      ask("dropCommit", cwd, () => {
        find(cwd).repo.refs.delete(startRef(id));
      }),
    keepPush: (cwd, id, commit) =>
      ask("keepPush", cwd, () => {
        const found = find(cwd);
        found.repo.refs.set(pushRef(id), idOf(found, commit));
      }),
    dropPush: (cwd, id) =>
      ask("dropPush", cwd, () => {
        find(cwd).repo.refs.delete(pushRef(id));
      }),
    hasMerges: (cwd, from, to) =>
      ask("hasMerges", cwd, () => hasMerges(find(cwd), from, to)),
    replayOnto: (cwd, { head, onto, start }) =>
      ask("replayOnto", cwd, () => {
        const found = find(cwd);
        if (hasMerges(found, start, head)) throw Error(mergeInside);
        return replayed(found, { head, onto, start });
      }),
    moveTo: (cwd, commit) =>
      ask("moveTo", cwd, () => advance(cwd, idOf(find(cwd), commit), true)),
    detachAt: (cwd, commit) =>
      ask("detachAt", cwd, () => {
        const found = find(cwd);
        const id = idOf(found, commit);
        const next = treeOf(found.repo, id);
        // `checkout` has this code when it refuses, also for an ignored file.
        if (others(cwd).found.some((f) => f.ignored && next.has(f.path)))
          throw failed(1);
        try {
          detach(cwd, id);
        } catch {
          throw failed(1);
        }
      }),
    treeOf: (cwd, commit) =>
      ask("treeOf", cwd, () => {
        const found = find(cwd);
        return commitOf(found.repo, idOf(found, commit)).tree;
      }),
    marksOf: (cwd, from, to) =>
      ask("marksOf", cwd, () => {
        const found = find(cwd);
        return inLine(found, from, to)
          .reverse()
          .map((id) => ({ id, mark: markOf(commitOf(found.repo, id)) }));
      }),
    markOf: (cwd, commit) =>
      ask("markOf", cwd, () => {
        const found = find(cwd);
        return markOf(commitOf(found.repo, idOf(found, commit)));
      }),
  } satisfies Partial<Git>;

  const author = {
    join(cwd: string, name: string) {
      const found = find(cwd);
      const { repo } = found;
      const [ours, theirs] = ["HEAD", name].map((n) => idOf(found, n));
      const id = keep(repo, {
        tree: clean(joined(repo, baseOf(repo, ours, theirs), ours, theirs)),
        ...{ parents: [ours, theirs], at: later(), message: "Merge " + name },
      });
      advance(cwd, id);
      return id;
    },
    replay(cwd: string, onto: string, start: string) {
      const found = find(cwd);
      const now = replayed(found, { anew: true, head: "HEAD", onto, start });
      if (!now.commit) throw Error("conflict in " + now.conflicts!.join(", "));
      advance(cwd, now.commit);
      return now.commit;
    },
  };
  return { answers, author };
}
