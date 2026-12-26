import { spawn } from "node:child_process";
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
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./orchestrators/index.ts";
import { atMost, byKey, cached } from "./sources/cache.ts";

// Gets a commit of origin into a store. `root` is the checkout that has the origin.
export type FetchCommit = (
  store: string,
  root: string,
  commit: string,
) => Promise<void>;

// The work of one side: a commit, and the changed files that are not in it because
// only a program of the repository could read them.
export interface Work {
  commit: string;
  unread: string[];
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

// Without the settings of the caller, which can name a program or another repository.
// The tests count the processes with the trace.
const plain = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("GIT_") || name.startsWith("GIT_TRACE2"),
    ),
  );

const settings = (values: [string, string][]) =>
  Object.fromEntries([
    ["GIT_CONFIG_COUNT", String(values.length)],
    ...values.flatMap(([key, value], i) => [
      [`GIT_CONFIG_KEY_${i}`, key],
      [`GIT_CONFIG_VALUE_${i}`, value],
    ]),
  ]);

const nobody = { NAME: "Ducky", EMAIL: "ducky@localhost", DATE: "@1 +0000" };

// The same content always gets the same commit ID.
const identity = Object.fromEntries(
  ["AUTHOR", "COMMITTER"].flatMap((role) =>
    Object.entries(nobody).map(([name, value]) => [
      `GIT_${role}_${name}`,
      value,
    ]),
  ),
);

const list = (output: string) => [
  ...new Set(output.split("\0").filter(Boolean)),
];

const lines = (paths: string[]) => paths.map((path) => path + "\0").join("");

interface Command {
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  // The exit codes that are an answer.
  codes?: number[];
  signal?: AbortSignal;
}

function start(args: string[], { cwd, env, input, codes, signal }: Command) {
  return new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    const child = spawn("git", args, {
      cwd,
      env: {
        ...plain(),
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
        ...env,
      },
      signal,
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 60_000,
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    // Git can end before it reads everything. Its exit code tells why.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("error", reject);
    child.on("close", (code) =>
      code !== null && (codes ?? [0]).includes(code)
        ? resolve({ code, stdout: Buffer.concat(chunks).toString() })
        : reject(Error(`git ${args[0]} failed`)),
    );
  });
}

const run = atMost(4, start);

// The programs that the settings of a checkout name, and settings without them.
async function programs(cwd: string, signal?: AbortSignal) {
  const { stdout } = await run(
    ["config", "-z", "--get-regexp", "^(filter|merge|hook)\\."],
    { cwd, env: {}, codes: [0, 1], signal },
  );
  const values = list(stdout).map((row) => {
    const [key, ...value] = row.split("\n");
    const [, section, name, variable] =
      key.match(/^(\w+)\.(?:(.*)\.)?([^.]+)$/s) ?? [];
    return { section, name, variable, value: value.join("\n") };
  });
  const named = (section: string, ...variables: string[]) =>
    new Set(
      values
        .filter((v) => v.section === section && v.name !== undefined)
        .filter((v) => !variables.length || variables.includes(v.variable))
        .map((v) => v.name),
    );
  const filters = named("filter", "clean", "process");
  return {
    filters,
    drivers: named("merge", "driver"),
    // For a file whose attributes name no driver.
    driver: values.findLast(
      (v) => v.section === "merge" && !v.name && v.variable === "default",
    )?.value,
    env: settings([
      ["core.hooksPath", devNull],
      ["core.fsmonitor", "false"],
      ["core.splitIndex", "false"],
      ["core.safecrlf", "false"],
      // `core.hooksPath` does not stop the hooks that are in the settings.
      ...[...named("hook")].map((name): [string, string] => [
        `hook.${name}.enabled`,
        "false",
      ]),
      ...[...filters].flatMap((name): [string, string][] => [
        [`filter.${name}.clean`, ""],
        [`filter.${name}.process`, ""],
        [`filter.${name}.required`, "false"],
      ]),
    ]),
  };
}

// Runs in the checkout, because its own settings can give the account. The commit goes
// to the store. Nobody is there to type a password.
export const fetchCommit: FetchCommit = async (store, root, commit) => {
  const url = await git(root, "remote", "get-url", "origin");
  const { env } = await programs(root);
  await start(
    [
      ...["fetch", "--quiet", "--no-tags", "--no-write-fetch-head"],
      ...["--no-auto-maintenance", "--no-recurse-submodules"],
      ...["--", url, commit],
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        ...env,
        GIT_OBJECT_DIRECTORY: join(store, "objects"),
        GIT_TERMINAL_PROMPT: "0",
      },
    },
  );
};

const nanoseconds = 1_000_000_000n;

// The date and size of a file, as the index has them.
const recorded = ({ ctimeNs, mtimeNs, size }: BigIntStats) =>
  [
    ...[ctimeNs, mtimeNs].flatMap((t) => [t / nanoseconds, t % nanoseconds]),
    size,
  ]
    .map((value) => BigInt.asUintN(32, value))
    .join(" ");

// The same for each path, from `ls-files --debug`.
function recordedIn(output: string) {
  const entries = output.matchAll(
    /([^\0]+)\0 +ctime: (\d+):(\d+)\n +mtime: (\d+):(\d+)\n.*\n.*\n +size: (\d+)\tflags: ([0-9a-f]+)\n/g,
  );
  // `git add -N` records a file whose content Git did not read.
  const intentToAdd = 0x20000000;
  return new Map(
    [...entries]
      .filter((entry) => !(parseInt(entry[7], 16) & intentToAdd))
      .map((entry) => [entry[1], entry.slice(2, 7).join(" ")]),
  );
}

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

// Tries merges in a throwaway repository that borrows the objects of the real one. It
// has no settings, so it cannot run a hook, a filter or a merge driver of the owner.
export async function openTrials(
  root: string,
  fetch: FetchCommit,
  signal: AbortSignal,
) {
  const openedAt = Date.now();
  const store = await mkdtemp(join(tmpdir(), "ducky-trials-"));
  const alternates = join(store, "objects/info/alternates");
  const inStore = {
    cwd: store,
    env: {
      ...identity,
      GIT_DIR: store,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: devNull,
    },
    signal,
  };
  const remove = () =>
    rm(store, { recursive: true, force: true, maxRetries: 3 });

  const inside = (args: string[], codes?: number[]) =>
    run(args, { ...inStore, codes });

  // Runs in the owner's checkout, without its programs. What it writes goes to the store.
  const inCheckout = (
    cwd: string,
    args: string[],
    env: Record<string, string> = {},
    input?: string,
  ) =>
    run(args, {
      cwd,
      env: { GIT_OBJECT_DIRECTORY: join(store, "objects"), ...env },
      input,
      signal,
    }).then(({ stdout }) => stdout);

  // The value of an attribute for each path.
  async function attributes(
    cwd: string,
    env: Record<string, string>,
    name: string,
    paths: string[],
    source: string[] = [],
  ) {
    if (!paths.length) return [];
    const args = [...source, "check-attr", "-z", "--stdin", name];
    const fields = (await inCheckout(cwd, args, env, lines(paths))).split("\0");
    return paths.map((path, i) => ({ path, value: fields[i * 3 + 2] }));
  }

  async function locate(worktree: string) {
    const args = ["rev-parse", "--absolute-git-dir", "HEAD", "HEAD^{tree}"];
    const [folder, head, headTree] = (await inCheckout(worktree, args)).split(
      "\n",
    );
    return { folder, head, headTree };
  }

  const commitTree = async (tree: string, ...parents: string[]) => {
    const { stdout } = await inside([
      ...["commit-tree", tree, "-m", "Work"],
      ...parents.flatMap((parent) => ["-p", parent]),
    ]);
    return stdout.trim();
  };

  // Exit code 1 means a conflict.
  async function merge(base: string, ...args: string[]) {
    const { stdout } = await inside(
      [
        ...["--attr-source=" + base, "merge-tree", "--write-tree", "-z"],
        ...["--name-only", "--no-messages", ...args],
      ],
      [0, 1],
    );
    const [tree, ...paths] = list(stdout);
    // Git adds the name of a side to a file that is a folder on the other one.
    const files = paths.map((path) => path.replace(/~[0-9a-f]{40,}$/, ""));
    return { tree, paths: [...new Set(files)] };
  }

  const has = (commit: string) =>
    inside(["cat-file", "-e", commit + "^{commit}"]).then(() => true as const);

  const download = atMost(2, fetch);

  const obtain = keep(async (commit) => {
    if (!/^[0-9a-f]{40,64}$/.test(commit)) return;
    return has(commit).catch(async () => {
      await download(store, root, commit);
      return has(commit);
    });
  }, 60);

  const local = keep(async (commit) => {
    const args = ["cat-file", "-e", commit + "^{commit}"];
    await run(args, { cwd: root, env: {}, signal });
    return true;
  }, 0);

  const ancestry = keep(async (key) => {
    const [commit, older] = key.split(" ");
    const args = ["merge-base", "--is-ancestor", older, commit];
    return (await inside(args, [0, 1])).code === 0;
  }, 60);

  // Brings the work up to date, where the base wins. So the lines that already conflict
  // with it are gone. `stuck` are the files that Git could still not merge.
  const settled = keep(async (key) => {
    const [base, work] = key.split(" ");
    const { tree, paths } = await merge(base, "-X", "ours", base, work);
    const commit = await commitTree(tree, work, base);
    const { stdout } = await inside([
      ...["diff-tree", "-r", "--name-only", "--no-renames", "-z"],
      ...[base, commit],
    ]);
    return { commit, stuck: paths, changed: list(stdout) };
  }, 300);

  const settingsOfRoot = cached(() => programs(root, signal), Infinity);

  // The files that Git merges with a program, among these.
  async function driven(base: string, paths: string[]) {
    const { drivers, driver, env } = await settingsOfRoot();
    if (!drivers.size) return [];
    const source = ["--attr-source=" + base];
    return (await attributes(root, env, "merge", paths, source))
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
    const { paths } = await merge(base, a.commit, b.commit);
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
    await inside(["init", "--quiet", "--bare", "--template="]);
    const objects = ["rev-parse", "--path-format=absolute", "--git-path"];
    await writeFile(
      alternates,
      (await run([...objects, "objects"], { cwd: root, env: {}, signal }))
        .stdout,
    );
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
      const { env, filters } = await programs(worktree, signal);
      // The main checkout has a folder there.
      const link = await readFile(join(worktree, ".git"), "utf8").catch(
        () => "",
      );
      const { folder, head, headTree } =
        before?.link === link ? before : await locate(worktree);
      const index = join(store, "index-" + crypto.randomUUID());
      const info = await stat(join(folder, "index"));
      const copied = { ...env, GIT_INDEX_FILE: index };
      const onCopy = (args: string[], input?: string) =>
        inCheckout(worktree, args, copied, input);
      try {
        await copyFile(join(folder, "index"), index);
        // Git trusts a file that is older than the index. A newer copy would hide a
        // change made in the same second.
        const second = Math.floor(info.mtimeMs / 1000);
        await utimes(index, second, second);
        const names = [
          "ls-files",
          "-z",
          "-m",
          "-d",
          "-o",
          "--exclude-standard",
        ];
        // Another repository is listed as a folder. A file that became a folder must
        // leave the index before the files in it are added.
        const listed = list(await onCopy(names))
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
        if (await onCopy(["ls-files", "-z", "-u"])) throw new UnfinishedMerge();
        const present = files.flatMap(({ path, state }) =>
          state === null ? [] : [path],
        );
        const filtered = filters.size
          ? await attributes(worktree, copied, "filter", present)
          : [];
        const unfiltered = new Set(
          filtered
            .filter(({ value }) => filters.has(value))
            .map(({ path }) => path),
        );
        // Without its filter, such a file looks changed. It is not when the index still
        // has its date and size.
        const known = unfiltered.size
          ? recordedIn(await onCopy(["ls-files", "-z", "--debug"]))
          : undefined;
        const unread = files.flatMap(({ path, state }) =>
          unfiltered.has(path) && known?.get(path) !== state ? [path] : [],
        );
        await onCopy(
          ["update-index", "-z", "--add", "--remove", "--replace", "--stdin"],
          lines(listed.filter((path) => !unfiltered.has(path))),
        );
        const tree = (await onCopy(["write-tree"])).trim();
        const commit = tree === headTree ? head : await commitTree(tree, head);
        return { commit, unread, stamp, head, headTree, folder, link };
      } finally {
        await rm(index, { force: true });
      }
    },
    // Whether there is something to compare. Undefined when Git could not tell.
    async changes(base: string, { commit, unread }: Work) {
      const known = await settled(base + " " + commit);
      return known && known.changed.length + unread.length > 0;
    },
    // Undefined when Git could not try.
    async compare(base: string, a: Work, b: Work) {
      const [found, inA, inB] = await Promise.all([
        tried([base, a.commit, b.commit].join(" ")),
        settled(base + " " + a.commit),
        settled(base + " " + b.commit),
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
