import { type BigIntStats } from "node:fs";
import {
  access,
  copyFile,
  lstat,
  mkdtemp,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Git } from "./git.ts";
import { atMost, byKey, cached } from "./sources/cache.ts";

// The work of one side: a commit, and the changed files that are not in it because
// only a program of the repository could read them.
export interface Work {
  commit: string;
  unread: string[];
  // The commit that a task started from, with code of other tasks that is not merged yet.
  start?: string;
}

export interface Snapshot extends Work {
  // Everything that this was read from, so that the same state is not read again.
  stamp: string;
  head: string;
  headTree: string;
  // The Git folder of the worktree, and the file in the worktree that leads to it.
  folder: string;
  link: string;
}

export class UnfinishedMerge extends Error {}

const keyOf = ({ commit, start }: Work) => [commit, start].join("/");

const nanoseconds = 1_000_000_000n;

// The date and size of a file, as the index has them.
const recorded = ({ ctimeNs, mtimeNs, size }: BigIntStats) =>
  [
    ...[ctimeNs, mtimeNs].flatMap((t) => [t / nanoseconds, t % nanoseconds]),
    size,
  ]
    .map((value) => BigInt.asUintN(32, value))
    .join(" ");

// Kept until the store is renewed. Without an answer, it asks again after a while.
const keep = <T>(
  load: (key: string) => Promise<T | undefined>,
  retrySeconds: number,
) =>
  byKey(
    (key) => load(key).catch(() => undefined),
    (value) => (value === undefined ? retrySeconds : Infinity),
    undefined,
    4096,
  );

// Tries merges in a throwaway repository that borrows the objects of the real one.
export async function openTrials(
  git: Pick<Git, "fetchCommit" | "openStore">,
  root: string,
  signal: AbortSignal,
) {
  const openedAt = Date.now();
  const store = await mkdtemp(join(tmpdir(), "ducky-trials-"));
  const alternates = join(store, "objects/info/alternates");
  const ask = git.openStore(root, store, signal);
  const remove = () =>
    rm(store, { recursive: true, force: true, maxRetries: 3 });

  const has = (commit: string) => ask.has(commit).then(() => true as const);

  const download = atMost(2, git.fetchCommit);

  const obtain = keep(async (commit) => {
    if (!/^[0-9a-f]{40,64}$/.test(commit)) return;
    return has(commit).catch(async () => {
      await download(store, root, commit);
      return has(commit);
    });
  }, 60);

  const local = keep(async (commit) => {
    await ask.rootHas(commit);
    return true;
  }, 0);

  const ancestry = keep(async (key) => {
    const [commit, older] = key.split(" ");
    return ask.contains(commit, older);
  }, 60);

  // Brings the work up to date, where the base wins. So the lines that already conflict
  // with it are gone. `stuck` are the files that Git could still not merge.
  const settled = keep(async (key) => {
    const [base, side] = key.split(" ");
    const [work, start] = side.split("/");
    const { tree, paths } = await ask.merge(
      ...([base, base, work, true] as const),
      start || undefined,
    );
    // With a start, only the base and the changes of the task itself. The history of the
    // task would bring the other code back.
    const commit = await ask.commitTree(
      ...([tree, ...(start ? [] : [work]), base] as const),
    );
    const changed = await ask.changed(base, commit);
    return { commit, stuck: paths, changed };
  }, 300);

  const settingsOfRoot = cached(() => ask.programs(root), Infinity);

  // The files that Git merges with a program, among these.
  async function driven(base: string, paths: string[]) {
    const settings = await settingsOfRoot();
    const { drivers, driver } = settings;
    if (!drivers.size) return [];
    return (await ask.mergeAttributes(paths, base, settings))
      .filter(({ value }) =>
        value === "unspecified"
          ? driver !== undefined && drivers.has(driver)
          : !["set", "unset"].includes(value) && drivers.has(value),
      )
      .map(({ path }) => path);
  }

  const tried = keep(async (key) => {
    const [base, ...works] = key.split(" ");
    const [a, b] = await Promise.all(
      works.map((work) => settled(base + " " + work)),
    );
    if (!a || !b) return;
    const { paths } = await ask.merge(base, a.commit, b.commit);
    const stuck = [...a.stuck, ...b.stuck];
    const files = paths.filter((path) => !stuck.includes(path));
    const inB = new Set(b.changed);
    const common = a.changed.filter((path) => inB.has(path));
    return {
      at: new Date().toISOString(),
      files,
      driven: await driven(base, [...new Set([...common, ...files])]),
    };
  }, 300);

  try {
    await ask.create();
    await writeFile(alternates, await ask.objects());
  } catch (error) {
    await remove();
    throw error;
  }

  return {
    openedAt,
    remove,
    // The settings of the owner can change between two rounds.
    startRound: () => settingsOfRoot.forget(),
    // macOS cleans the temporary folder.
    exists: () =>
      access(alternates).then(
        () => true,
        () => false,
      ),
    // Whether the store has this commit now. It fetches one that is not on this Mac.
    obtain: async (commit: string) => !!(await obtain(commit)),
    // Whether the owner's repository has it.
    isLocal: async (commit: string) => !!(await local(commit)),
    // Whether the first commit has the second one in its history.
    contains: async (commit: string, older: string) =>
      !!(await ancestry(commit + " " + older)),
    // The state of a worktree, or `before` when nothing changed since. Give `before`
    // only when HEAD did not move, so that Git is not asked for it again.
    async read(worktree: string, before?: Snapshot): Promise<Snapshot> {
      const settings = await ask.programs(worktree);
      const { filters } = settings;
      // The main checkout has a folder there.
      const link = await readFile(join(worktree, ".git"), "utf8").catch(
        () => "",
      );
      const { folder, head, headTree } =
        before?.link === link ? before : await ask.locate(worktree);
      const index = join(store, "index-" + crypto.randomUUID());
      const info = await stat(join(folder, "index"));
      const copied = ask.withIndex(worktree, index, settings);
      try {
        await copyFile(join(folder, "index"), index);
        // Git trusts a file that is older than the index. A newer copy would hide a
        // change made in the same second.
        const second = Math.floor(info.mtimeMs / 1000);
        await utimes(index, second, second);
        // Another repository is listed as a folder. A file that became a folder must
        // leave the index before the files in it are added.
        const listed = (await copied.changed())
          .filter((path) => !path.endsWith("/"))
          .sort();
        const files = await Promise.all(
          listed.map(async (path) => {
            const file = await lstat(join(worktree, path), {
              bigint: true,
            }).catch(() => null);
            return {
              path,
              state: file && recorded(file),
              mode: Number(file?.mode),
            };
          }),
        );
        const stamp = JSON.stringify([head, info.size, info.mtimeMs, files]);
        if (before?.stamp === stamp) return before;
        if (await copied.isMerging()) throw new UnfinishedMerge();
        const present = files.flatMap(({ path, state }) =>
          state === null ? [] : [path],
        );
        const filtered = filters.size
          ? await copied.filterAttributes(present)
          : [];
        const unfiltered = new Set(
          filtered
            .filter(({ value }) => filters.has(value))
            .map(({ path }) => path),
        );
        // Without its filter, such a file looks changed. It is not when the index still
        // has its date and size.
        const known = unfiltered.size ? await copied.recorded() : undefined;
        const unread = files.flatMap(({ path, state }) =>
          unfiltered.has(path) && known?.get(path) !== state ? [path] : [],
        );
        await copied.update(listed.filter((path) => !unfiltered.has(path)));
        const tree = await copied.writeTree();
        const commit =
          tree === headTree ? head : await ask.commitTree(tree, head);
        return { commit, unread, stamp, head, headTree, folder, link };
      } finally {
        await rm(index, { force: true });
      }
    },
    // Whether there is something to compare. Undefined when Git could not tell.
    async changes(base: string, work: Work) {
      const known = await settled(base + " " + keyOf(work));
      return known && known.changed.length + work.unread.length > 0;
    },
    // Undefined when Git could not try.
    async compare(base: string, a: Work, b: Work) {
      const [found, inA, inB] = await Promise.all([
        tried([base, keyOf(a), keyOf(b)].join(" ")),
        settled(base + " " + keyOf(a)),
        settled(base + " " + keyOf(b)),
      ]);
      if (!found || !inA || !inB) return;
      const allA = new Set([...inA.changed, ...a.unread]);
      const allB = new Set([...inB.changed, ...b.unread]);
      const unread = [...a.unread, ...b.unread].filter(
        (path) => allA.has(path) && allB.has(path),
      );
      const skipped = [...new Set([...found.driven, ...unread])];
      return {
        at: found.at,
        files: found.files.filter((path) => !skipped.includes(path)),
        skipped,
      };
    },
  };
}

export type Trials = Awaited<ReturnType<typeof openTrials>>;
