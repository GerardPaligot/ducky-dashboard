import { execFile, execFileSync, spawn } from "node:child_process";
import { devNull } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { isNumbered } from "../shared/launch.ts";
import { atMost } from "./sources/cache.ts";

// The only file of the server that starts Git. Every other one gets a `Git`, so a test can
// give the repositories of `repositories.fixture.ts` instead.

const execute = promisify(execFile);

export type Worktrees = Map<
  string,
  { branch: string; head: string; main: boolean; locked: boolean }
>;

// How a set of questions is asked: what comes before the command, and its limits.
interface Way {
  before: string[];
  timeout: number;
  maxBuffer: number;
}

const usual: Way = {
  before: [],
  timeout: 15_000,
  maxBuffer: 8 * 1024 * 1024,
};
// A repository's own diff programs never run.
const forChanges: Way = {
  before: ["--no-optional-locks"],
  timeout: 15_000,
  maxBuffer: 33_554_432,
};
// Before a removal.
const careful: Way = {
  before: ["--no-optional-locks", "-c", "log.showSignature=false"],
  timeout: 60_000,
  maxBuffer: 64 * 1024 * 1024,
};

// A deletion that is stopped halfway leaves a part of the folder.
export const removeTimeout = 600_000;

const plainDiff = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--no-color",
];

// Nobody is there to type a password.
const withoutPassword = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0" });

const fields = (output: string) => output.split("\0").filter(Boolean);
const lines = (output: string) => output.split("\n").filter(Boolean);
const withoutEnd = (output: string) => output.replace(/\n$/, "");

// Git also gives the refs below a name that does not end with a slash.
export const isBelow = (ref: string, name: string) =>
  name.endsWith("/") && ref.startsWith(name);

const codeOf = (error: unknown) => (error as { code?: unknown }).code;

// The first worktree that Git lists is the main checkout.
function parseWorktrees(output: string) {
  const found: Worktrees = new Map();
  const entry = (main: boolean) => ({
    branch: "",
    head: "",
    main,
    locked: false,
  });
  let current = entry(true);
  let path = "";
  for (const field of output.split("\0")) {
    if (field.startsWith("worktree ")) {
      current = entry(!path);
      path = field.slice("worktree ".length);
      found.set(path, current);
    }
    // A bare repository has no files of its own.
    if (field === "bare") found.delete(path);
    if (/^locked\b/.test(field)) current.locked = true;
    if (field.startsWith("HEAD ")) current.head = field.slice("HEAD ".length);
    if (field.startsWith("branch refs/heads/"))
      current.branch = field.slice("branch refs/heads/".length);
  }
  return found;
}

// `patience` multiplies every time limit. Only the tests change it.
export function createGit(patience = 1) {
  const run = (
    cwd: string,
    { before, ...limits }: Way,
    args: string[],
    env?: NodeJS.ProcessEnv,
  ) =>
    execute("git", [...before, ...args], {
      ...limits,
      timeout: limits.timeout * patience,
      cwd,
      env,
      encoding: "utf8",
    });
  const ask = async (cwd: string, way: Way, ...args: string[]) =>
    (await run(cwd, way, args)).stdout;
  const line = async (cwd: string, ...args: string[]) =>
    (await ask(cwd, usual, ...args)).trim();
  const compare: Compare = (args, command) => inTurn(args, command, patience);

  return {
    // The Git folder that all the worktrees of a repository share.
    sharedFolder: (cwd: string) =>
      line(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    // The same, with the limits of the questions before a removal.
    sharedFolderOf: async (cwd: string) =>
      withoutEnd(
        await ask(
          cwd,
          careful,
          ...["rev-parse", "--path-format=absolute", "--git-common-dir"],
        ),
      ),
    // The checkout that has a folder, its own Git folder and the shared one. The errors
    // are in English, because the caller reads them.
    async checkoutOf(cwd: string) {
      const { stdout } = await run(
        cwd,
        usual,
        [
          ...["rev-parse", "--path-format=absolute"],
          ...["--show-toplevel", "--git-dir", "--git-common-dir"],
        ],
        { ...process.env, LC_ALL: "C" },
      );
      const [top, folder, shared] = stdout.trim().split("\n");
      return { top, folder, shared };
    },
    // Exit code 2 when there is none.
    originUrl: async (cwd: string, timeout = usual.timeout) =>
      (
        await ask(
          cwd,
          { ...usual, timeout },
          ...["remote", "get-url", "origin"],
        )
      ).trim(),
    worktrees: async (cwd: string) =>
      parseWorktrees(
        await ask(cwd, usual, ...["worktree", "list", "--porcelain", "-z"]),
      ),

    // Such as "origin/main", or null when origin/HEAD is not set.
    async defaultBranch(cwd: string) {
      const base = await line(
        cwd,
        ...["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
      ).catch((error) => {
        // Git has this code for a name that does not exist.
        if (codeOf(error) === 1) return "";
        throw error;
      });
      return base.startsWith("origin/") ? base : null;
    },
    // The branch that a folder without origin/HEAD starts from: main, master, or the one of
    // its main checkout. Undefined when it has no branch.
    async localDefault(cwd: string) {
      const ref = "refs/heads/";
      const found = lines(
        await line(
          cwd,
          ...["for-each-ref", "--format=%(refname)"],
          ...[ref + "main", ref + "master"],
        ),
      ).map((name) => name.slice(ref.length));
      const named = ["main", "master"].find((name) => found.includes(name));
      if (named) return named;
      const all = parseWorktrees(
        await ask(cwd, usual, ...["worktree", "list", "--porcelain", "-z"]),
      );
      return [...all.values()].find((w) => w.main)?.branch || undefined;
    },
    // The commit of each of these refs that exists, such as "refs/heads/main". A name that ends
    // with a slash stands for what is below it. `to` is the ref that a symbolic one names.
    async refs(cwd: string, names: string[]) {
      const rows = await line(
        cwd,
        ...["for-each-ref", "--format=%(refname) %(objectname) %(symref)"],
        ...names,
      );
      return new Map(
        lines(rows).flatMap((row) => {
          const [ref, commit, to = ""] = row.split(" ");
          return names.some((n) => ref === n || isBelow(ref, n))
            ? [[ref, { commit, to }] as const]
            : [];
        }),
      );
    },
    // One line for each branch of origin, with its commit.
    originBranches: (cwd: string) =>
      line(
        cwd,
        ...["for-each-ref", "--format=%(objectname) %(refname)"],
        "refs/remotes/origin",
      ),
    // The commit of each of these branches of origin that exists.
    async originCommits(cwd: string, names: string[]) {
      const ref = "refs/remotes/origin/";
      const rows = await line(
        cwd,
        ...["for-each-ref", "--format=%(refname) %(objectname)"],
        ...names.map((name) => ref + name),
      );
      return new Map(
        lines(rows).flatMap((row) => {
          const [name, commit] = row.split(" ");
          const branch = name.slice(ref.length);
          // Git also gives the branches below a name.
          return names.includes(branch) ? [[branch, commit] as const] : [];
        }),
      );
    },
    // The local branches with this name, or with this name and a number.
    async branchesOf(cwd: string, name: string) {
      const ref = "refs/heads/";
      const rows = await line(
        cwd,
        ...["for-each-ref", "--format=%(refname)"],
        ...[ref + name, ref + name + "-*"],
      );
      return lines(rows)
        .map((row) => row.slice(ref.length))
        .filter((branch) => isNumbered(name, branch));
    },
    head: (cwd: string) => line(cwd, "rev-parse", "HEAD"),
    // Rejects when the name leads to no commit.
    commitAt: (cwd: string, ref: string) =>
      line(cwd, "rev-parse", "--verify", ref + "^{commit}"),
    // False also when Git cannot tell.
    contains: (cwd: string, branch: string, commit: string) =>
      line(cwd, "merge-base", "--is-ancestor", commit, branch).then(
        () => true,
        () => false,
      ),
    // A commit of `head` that this ref does not have, or nothing.
    beyondRef: (cwd: string, head: string, ref: string) =>
      line(cwd, "rev-list", "--max-count=1", head, "--not", ref),
    // A commit of `head` that no branch of origin has, or nothing.
    beyondOrigin: (cwd: string, head: string) =>
      line(cwd, "rev-list", "--max-count=1", head, "--not", "--remotes=origin"),
    countBeyondOrigin: async (cwd: string, head: string) =>
      Number(
        await line(
          cwd,
          ...["rev-list", "--count", head, "--not", "--remotes=origin"],
        ),
      ),

    // The default branch that origin has now. Undefined when it names none.
    async remoteDefault(cwd: string) {
      const { stdout } = await run(
        cwd,
        { ...usual, timeout: 30_000 },
        ["ls-remote", "--symref", "origin", "HEAD"],
        withoutPassword(),
      );
      return stdout.match(/^ref: refs\/heads\/(\S+)\tHEAD$/m)?.[1];
    },
    // Brings a branch of origin up to date.
    async fetchBranch(cwd: string, branch: string) {
      await run(
        cwd,
        { ...usual, timeout: 120_000 },
        [
          ...["fetch", "--no-tags", "--no-write-fetch-head"],
          ...["--no-recurse-submodules", "origin"],
          `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
        ],
        withoutPassword(),
      );
    },
    // The same for a form, which waits less.
    async refreshBranch(cwd: string, branch: string) {
      await run(
        cwd,
        { ...usual, timeout: 60_000 },
        [
          ...["fetch", "--quiet", "--no-tags", "--no-write-fetch-head"],
          "origin",
          `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
        ],
        withoutPassword(),
      );
    },

    // One line for each change that is in no commit. Empty when there is none.
    uncommitted: (cwd: string) =>
      line(
        cwd,
        ...["--no-optional-locks", "status", "--porcelain"],
        "--untracked-files=normal",
      ),
    // The path of each changed file, also in a new folder.
    uncommittedFiles: async (cwd: string) =>
      fields(
        await ask(
          cwd,
          usual,
          ...["--no-optional-locks", "status", "--porcelain", "-z"],
          ...["--no-renames", "--untracked-files=all"],
        ),
      ).map((row) => row.slice(3)),

    // What a folder of a commit has. `at` is a commit, or a commit and a path.
    entries: async (cwd: string, at: string) =>
      fields(await line(cwd, "ls-tree", "-z", "--full-tree", at)).map((row) => {
        const [about, name] = row.split("\t");
        return { type: about.split(" ")[1], name };
      }),
    entryNames: async (cwd: string, at: string) =>
      fields(
        await line(cwd, "ls-tree", "-z", "--full-tree", "--name-only", at),
      ),
    // Those of these paths that are files of a commit.
    async filesAt(cwd: string, commit: string, paths: string[]) {
      if (!paths.length) return [];
      const found = await line(
        cwd,
        ...["--literal-pathspecs", "ls-tree", "-z", "--full-tree", commit],
        ...["--", ...paths],
      );
      return fields(found).flatMap((row) => {
        const [about, path] = row.split("\t");
        // Git shows what a folder has for a path that ends with a slash.
        return about.split(" ")[1] !== "tree" && paths.includes(path)
          ? path
          : [];
      });
    },
    // Whether a rule ignores this path, also when a commit has it.
    isIgnored: (cwd: string, path: string) =>
      line(cwd, "check-ignore", "-q", "--no-index", path).then(
        () => true,
        (error) => {
          // Git has this code for a file that no rule ignores.
          if (codeOf(error) === 1) return false;
          throw error;
        },
      ),
    // The file with the rules of this Mac only.
    excludeFile: (cwd: string) =>
      line(
        cwd,
        ...["rev-parse", "--path-format=absolute"],
        ...["--git-path", "info/exclude"],
      ),
    // The ignored files in this folder.
    ignoredIn: async (cwd: string, folder: string) =>
      fields(
        await line(
          cwd,
          ...["ls-files", "--others", "--ignored", "--exclude-standard", "-z"],
          ...["--", folder],
        ),
      ),
    // The other ones. A folder where all is ignored counts as one, and ends with "/".
    ignoredOutside: async (cwd: string, folder: string) =>
      fields(
        await line(
          cwd,
          ...["ls-files", "--others", "--ignored", "--exclude-standard", "-z"],
          ...["--directory", "--no-empty-directory", "--", ".", `:!${folder}`],
        ),
      ),
    // Puts a text in the store, where no branch leads to it. Gives its ID.
    keepText: (cwd: string, text: string) =>
      execFileSync("git", ["hash-object", "-w", "--stdin"], {
        timeout: usual.timeout * patience,
        maxBuffer: usual.maxBuffer,
        cwd,
        input: text,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "ignore"],
      }).trim(),

    // The changes of an agent. They compare the files with a commit.
    topFolder: async (cwd: string) =>
      withoutEnd(await ask(cwd, forChanges, "rev-parse", "--show-toplevel")),
    // The lines of `from` that `to` changes or removes, as "start,count" for each file.
    async replacedIn(cwd: string, from: string, to: string) {
      const diff = ["diff", ...plainDiff, "--diff-filter=MD"];
      const names = fields(
        await ask(cwd, forChanges, ...diff, "--name-only", "-z", from, to),
      );
      const patch = await ask(
        ...([cwd, forChanges, ...diff, "--unified=0", from, to] as const),
      );
      // A line of a file starts with another character.
      const patches = patch.split(/^diff --git .*\n/m).slice(1);
      return new Map(
        names.map((name, i) => [
          name,
          [...patches[i].matchAll(/^@@ -(\d+)(?:,(\d+))? /gm)]
            .filter(([, , count]) => count !== "0")
            .map(([, start, count = "1"]) => `${start},${count}`),
        ]),
      );
    },
    // The commit that last wrote each of these lines, as `commit` has them.
    async blame(cwd: string, commit: string, path: string, ranges: string[]) {
      const rows = await ask(
        ...([cwd, forChanges, "blame", "--porcelain"] as const),
        ...["--no-textconv", "--ignore-revs-file="],
        ...ranges.map((range) => "-L" + range.replace(",", ",+")),
        ...[commit, "--", path],
      );
      return [...rows.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)].map(
        ([, id]) => id,
      );
    },
    // The commits of a branch itself, without those that a merge brought. The latest first.
    mainline: async (cwd: string, branch: string) =>
      lines(
        await ask(
          ...([cwd, forChanges, "log", "--first-parent"] as const),
          ...["--format=%H %s", "--end-of-options", branch],
        ),
      ).map((row) => ({ id: row.slice(0, 40), title: row.slice(41) })),
    // The commits after `from`, up to `to`, that have it in their history.
    after: async (cwd: string, from: string, to: string) =>
      new Set(
        lines(
          await ask(
            ...([cwd, forChanges, "rev-list", "--ancestry-path"] as const),
            `${from}..${to}`,
          ),
        ),
      ),
    // The same commits as `from..to` in the log, the latest first.
    commitsBetween: async (cwd: string, from: string, to: string) =>
      lines(
        await ask(
          ...([cwd, forChanges, "log", "--format=%H %s"] as const),
          ...["--end-of-options", `${from}..${to}`],
        ),
      ).map((row) => ({ id: row.slice(0, 40), title: row.slice(41) })),
    // A commit by its ID, which can be short, and how many lines it adds and removes.
    async sizeOf(cwd: string, commit: string) {
      const shown = await ask(
        ...([cwd, forChanges, "show", ...plainDiff] as const),
        ...["--diff-merges=first-parent", "--numstat", "--format=%H"],
        ...["--end-of-options", commit],
      );
      return {
        id: shown.slice(0, 40),
        lines: [...shown.matchAll(/^(\d+)\t(\d+)\t/gm)].reduce(
          (sum, [, added, removed]) => sum + Number(added) + Number(removed),
          0,
        ),
      };
    },
    mergeBase: async (cwd: string, ref: string, head = "HEAD") =>
      (await ask(cwd, forChanges, "merge-base", head, ref)).trim(),
    changedSince: async (cwd: string, commit: string) =>
      fields(
        await ask(
          cwd,
          forChanges,
          ...["diff", ...plainDiff, "--name-only", "-z", commit, "--"],
        ),
      ),
    // `status` is a letter, such as "A" for a new file. With `to`, up to that commit,
    // whatever the files of the checkout are.
    async statusSince(cwd: string, commit: string, to?: string) {
      const found = fields(
        await ask(
          cwd,
          forChanges,
          ...["diff", ...plainDiff, "--name-status", "-z", commit],
          ...(to ? [to, "--"] : ["--"]),
        ),
      );
      const files: { status: string; path: string }[] = [];
      for (let i = 0; i + 1 < found.length; i += 2)
        files.push({ status: found[i], path: found[i + 1] });
      return files;
    },
    // The changed lines of each file, in the same way. Without numbers for one that is not
    // text.
    linesSince: async (cwd: string, commit: string, to?: string) =>
      new Map(
        fields(
          await ask(
            cwd,
            forChanges,
            ...["diff", ...plainDiff, "--numstat", "-z", commit],
            ...(to ? [to, "--"] : ["--"]),
          ),
        ).map((row): [string, { added?: number; removed?: number }] => {
          const [added, removed, ...path] = row.split("\t");
          return [
            path.join("\t"),
            added === "-"
              ? {}
              : { added: Number(added), removed: Number(removed) },
          ];
        }),
      ),
    // The files that no commit has and no rule ignores.
    untracked: async (cwd: string) =>
      fields(
        await ask(
          cwd,
          forChanges,
          ...["ls-files", "--others", "--exclude-standard", "-z"],
        ),
      ),
    patchSince: (cwd: string, commit: string, path: string) =>
      ask(
        cwd,
        forChanges,
        ...["--literal-pathspecs", "diff", ...plainDiff, commit, "--", path],
      ),
    patchOfNew: (cwd: string, path: string) =>
      ask(
        cwd,
        forChanges,
        ...["diff", "--no-index", ...plainDiff, "--", "/dev/null", path],
      ).catch((error: { code?: unknown; stdout?: string }) => {
        // Git exits with 1 when the two sides differ, which they always do here.
        if (error.code !== 1 || !error.stdout) throw error;
        return error.stdout;
      }),

    // What a cleanup asks. `folder` is the private Git folder of a worktree, which Git
    // deletes with it, and `root` a checkout that stays.

    // One row for each changed file, also in a submodule. `partial` when Git could not
    // open a folder, because it only warns about that. Not trimmed, because the name of a
    // file can start or end with a space.
    async statusOf(cwd: string) {
      const { stdout, stderr } = await run(cwd, careful, [
        ...["status", "--porcelain", "-z", "--no-renames"],
        ...["--untracked-files=all", "--ignore-submodules=none"],
      ]);
      return { files: fields(stdout), partial: !!stderr };
    },
    async placeOf(cwd: string) {
      const [top, folder, head] = lines(
        await ask(
          cwd,
          careful,
          ...["rev-parse", "--path-format=absolute"],
          ...["--show-toplevel", "--git-dir", "HEAD"],
        ),
      );
      return { top, folder, head };
    },
    // When HEAD moved last, in seconds. Undefined without a history.
    async movedAt(cwd: string) {
      const row = await ask(
        cwd,
        careful,
        ...["log", "-g", "-1", "--date=unix", "--format=%gd"],
      );
      const seconds = row.match(/@\{(\d+)\}/)?.[1];
      return seconds === undefined ? undefined : Number(seconds);
    },
    committedAt: async (cwd: string, commit: string) =>
      Number(await ask(cwd, careful, "log", "-1", "--format=%ct", commit)),
    // Every file that Git follows. The tag has a small letter, or S, when Git leaves out
    // its changes.
    indexed: async (cwd: string) =>
      (await ask(cwd, careful, "ls-files", "-s", "-v", "-z"))
        .split("\0")
        .flatMap((row) => {
          const [, tag, mode, name] =
            row.match(/^(\S) (\d+) [^\t]*\t(.*)$/s) ?? [];
          return name ? [{ tag, mode, name }] : [];
        }),
    // Each commit that HEAD was on.
    history: async (root: string, folder: string) =>
      lines(
        await ask(
          root,
          careful,
          ...["--git-dir=" + folder, "log", "-g", "--format=%H", "HEAD"],
        ),
      ),
    // The same for the branches, whose history stays.
    branchHistory: async (root: string) =>
      lines(
        await ask(root, careful, ...["log", "-g", "--format=%H", "--branches"]),
      ),
    // The commits that nothing else leads to, from these and the private refs.
    lostWith: async (
      root: string,
      folder: string,
      commits: Iterable<string>,
      known: string[],
    ) =>
      lines(
        await ask(
          root,
          careful,
          ...["--git-dir=" + folder, "rev-list", ...commits],
          ...["--glob=refs/worktree", "--not"],
          ...["--branches", "--tags", "--remotes", ...known],
        ),
      ),
    hasStaged: async (root: string, folder: string) =>
      !!(await ask(
        root,
        careful,
        ...["--git-dir=" + folder, "diff-index"],
        ...["--cached", "--name-only", "HEAD"],
      )),
    // How many commits of `head` this name does not have. `known` is a ref, or the
    // branches of a remote, as "--remotes=origin".
    countBeyond: async (root: string, head: string, known: string) =>
      Number(
        await ask(
          root,
          careful,
          ...["rev-list", "--count", head, "--not", known],
        ),
      ),
    tipOf: async (root: string, ref: string) =>
      (await ask(root, careful, "rev-parse", ref)).trim(),
    // The branches of origin that have this commit, with their last one.
    async originBranchesWith(root: string, commit: string) {
      const remote = "refs/remotes/origin/";
      const rows = await ask(
        root,
        careful,
        ...["for-each-ref", "--contains=" + commit],
        ...["--format=%(objectname) %(refname)", remote],
      );
      return lines(rows).map((row) => {
        const [tip, ref] = row.split(" ");
        return { tip, branch: ref.slice(remote.length) };
      });
    },
    // The branch that each local one follows, or an empty name.
    async upstreams(root: string) {
      const rows = await ask(
        root,
        careful,
        ...["for-each-ref", "--format=%(refname) %(upstream:remoteref)"],
        "refs/heads",
      );
      return new Map(
        lines(rows).map((row) => {
          const [branch, upstream = ""] = row
            .split(" ")
            .map((ref) => ref.replace("refs/heads/", ""));
          return [branch, upstream] as const;
        }),
      );
    },
    // The commit and the reason of each move of HEAD in a submodule. `module` is its Git
    // folder, whose settings can name a folder that is gone.
    moduleHistory: async (module: string) =>
      lines(
        await ask(
          module,
          careful,
          ...["--git-dir=" + module, "--work-tree=."],
          ...["log", "-g", "--format=%H %gs", "HEAD"],
        ),
      ),
    // The commits of a submodule that its remote does not have.
    moduleCommits: async (
      module: string,
      commits: Iterable<string>,
      ...known: string[]
    ) =>
      lines(
        await ask(
          module,
          careful,
          ...["--git-dir=" + module, "--work-tree=.", "rev-list", ...commits],
          ...["--glob=refs/worktree", ...known, "--remotes"],
        ),
      ),
    // Never forces.
    async removeWorktree(root: string, path: string) {
      await run(root, { ...usual, timeout: removeTimeout }, [
        ...["worktree", "remove", path],
      ]);
    },

    fetchCommit,
    openStore: (root: string, store: string, signal: AbortSignal) =>
      openStore(compare, root, store, signal),
  };

  // Gets a commit of origin into a store. `root` is the checkout that has the origin. Runs
  // there, because its own settings can give the account. The commit goes to the store.
  async function fetchCommit(store: string, root: string, commit: string) {
    const url = await line(root, "remote", "get-url", "origin");
    const { env } = await programs(compare, root);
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
      patience,
    );
  }
}

export type Git = ReturnType<typeof createGit>;

export const realGit = createGit();

// Comparing tasks, in a repository that is not the owner's.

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

const distinct = (output: string) => [...new Set(fields(output))];

const input = (paths: string[]) => paths.map((path) => path + "\0").join("");

interface Command {
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  // The exit codes that are an answer.
  codes?: number[];
  signal?: AbortSignal;
}

function start(
  args: string[],
  { cwd, env, input, codes, signal }: Command,
  patience: number,
) {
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
      timeout: 60_000 * patience,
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

const inTurn = atMost(4, start);

type Compare = (args: string[], command: Command) => ReturnType<typeof start>;

// The programs that the settings of a checkout name, and settings without them.
async function programs(compare: Compare, cwd: string, signal?: AbortSignal) {
  const { stdout } = await compare(
    ["config", "-z", "--get-regexp", "^(filter|merge|hook)\\."],
    { cwd, env: {}, codes: [0, 1], signal },
  );
  const values = distinct(stdout).map((row) => {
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
    // For the commands that must not start one of these.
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
    ]) as Record<string, string>,
  };
}

export type Programs = Awaited<ReturnType<typeof programs>>;

// A throwaway repository in the folder `store`. It has no settings, so it cannot run a
// hook, a filter or a merge driver of the owner. `create` makes it borrow the objects of
// `root`, whose own store gets nothing.
function openStore(
  compare: Compare,
  root: string,
  store: string,
  signal: AbortSignal,
) {
  const objects = join(store, "objects");
  const env = {
    ...identity,
    GIT_DIR: store,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: devNull,
  };
  const inside = (args: string[], codes?: number[]) =>
    compare(args, { cwd: store, env, signal, codes });

  // Runs in the owner's checkout, without its programs. What it writes goes to the store.
  const inCheckout = async (
    cwd: string,
    args: string[],
    env: Record<string, string> = {},
    input?: string,
  ) =>
    (
      await compare(args, {
        cwd,
        env: { GIT_OBJECT_DIRECTORY: objects, ...env },
        input,
        signal,
      })
    ).stdout;

  return {
    create: () => inside(["init", "--quiet", "--bare", "--template="]),
    // Where `root` has its objects, as a line of the file `alternates`.
    async objects() {
      const path = ["rev-parse", "--path-format=absolute", "--git-path"];
      const command = { cwd: root, env: {}, signal };
      return (await compare([...path, "objects"], command)).stdout;
    },
    programs: (cwd: string) => programs(compare, cwd, signal),

    // These reject when the commit is not there.
    has: async (commit: string) => {
      await inside(["cat-file", "-e", commit + "^{commit}"]);
    },
    rootHas: async (commit: string) => {
      const args = ["cat-file", "-e", commit + "^{commit}"];
      await compare(args, { cwd: root, env: {}, signal });
    },
    // Whether the first commit has the second one in its history.
    contains: async (commit: string, older: string) =>
      (await inside(["merge-base", "--is-ancestor", older, commit], [0, 1]))
        .code === 0,
    async commitTree(tree: string, ...parents: string[]) {
      const { stdout } = await inside([
        ...["commit-tree", tree, "-m", "Work"],
        ...parents.flatMap((parent) => ["-p", parent]),
      ]);
      return stdout.trim();
    },
    // The merged files, and the paths where Git found a conflict. With `ours`, the first
    // side wins where the lines conflict. The attributes come from `base`.
    async merge(base: string, a: string, b: string, ours = false) {
      // Exit code 1 means a conflict.
      const { stdout } = await inside(
        [
          ...["--attr-source=" + base, "merge-tree", "--write-tree", "-z"],
          ...["--name-only", "--no-messages", ...(ours ? ["-X", "ours"] : [])],
          ...[a, b],
        ],
        [0, 1],
      );
      const [tree, ...paths] = distinct(stdout);
      // Git adds the name of a side to a file that is a folder on the other one.
      const files = paths.map((path) => path.replace(/~[0-9a-f]{40,}$/, ""));
      return { tree, paths: [...new Set(files)] };
    },
    async changed(a: string, b: string) {
      const { stdout } = await inside([
        ...["diff-tree", "-r", "--name-only", "--no-renames", "-z"],
        ...[a, b],
      ]);
      return distinct(stdout);
    },
    // The value of the attribute `merge` for each path, as this commit gives it.
    mergeAttributes: (paths: string[], base: string, { env }: Programs) =>
      attributes(root, env, "merge", paths, ["--attr-source=" + base]),

    async locate(worktree: string) {
      const args = ["rev-parse", "--absolute-git-dir", "HEAD", "HEAD^{tree}"];
      const answer = await inCheckout(worktree, args);
      const [folder, head, headTree] = answer.split("\n");
      return { folder, head, headTree };
    },
    // Questions about the files of a worktree with `index`, a copy of its index.
    withIndex(worktree: string, index: string, { env }: Programs) {
      const copied = { ...env, GIT_INDEX_FILE: index };
      const onCopy = (args: string[], input?: string) =>
        inCheckout(worktree, args, copied, input);
      return {
        // Changed, deleted and new files. Another repository is a folder with "/".
        changed: async () =>
          distinct(
            await onCopy([
              ...["ls-files", "-z", "-m", "-d", "-o", "--exclude-standard"],
            ]),
          ),
        isMerging: async () => !!(await onCopy(["ls-files", "-z", "-u"])),
        filterAttributes: (paths: string[]) =>
          attributes(worktree, copied, "filter", paths),
        // The date and size that the index has for each file, without those whose content
        // Git did not read.
        recorded: async () =>
          recordedIn(await onCopy(["ls-files", "-z", "--debug"])),
        update: async (paths: string[]) => {
          await onCopy(
            [
              ...["update-index", "-z", "--add", "--remove"],
              ...["--replace", "--stdin"],
            ],
            input(paths),
          );
        },
        writeTree: async () => (await onCopy(["write-tree"])).trim(),
      };
    },
  };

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
    const answer = await inCheckout(cwd, args, env, input(paths));
    const fields = answer.split("\0");
    return paths.map((path, i) => ({ path, value: fields[i * 3 + 2] }));
  }
}

export type Store = ReturnType<typeof openStore>;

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
