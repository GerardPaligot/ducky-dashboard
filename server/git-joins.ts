// What Ducky asks Git to put the work of several tasks together, and to compare their
// commits. `git.ts` is the only file that starts Git, so it gives its runner.

// Runs one command, with the limits of the questions about changes.
type Run = (
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
) => Promise<{ stdout: string }>;

export const plainDiff = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--no-color",
];

export const fields = (output: string) => output.split("\0").filter(Boolean);
export const lines = (output: string) => output.split("\n").filter(Boolean);

const nobody = Object.fromEntries(
  ["AUTHOR", "COMMITTER"].flatMap((role) => [
    [`GIT_${role}_NAME`, "Ducky"],
    [`GIT_${role}_EMAIL`, "ducky@localhost"],
  ]),
);

// Where the start of an early task is kept. It is never pushed.
export const startRef = (id: string) => "refs/ducky/early/" + id;

// What stays the same when a commit is replayed: its date, its author and its title. It has
// an address, so nobody may store or log it.
const markFormat = "%at%x00%ae%x00%s";

export function joinsOf(run: Run) {
  const ask = async (cwd: string, ...args: string[]) =>
    (await run(cwd, args)).stdout;
  return {
    // The same commits as `from..to` in the log, the latest first.
    commitsBetween: async (cwd: string, from: string, to: string) =>
      lines(
        await ask(
          ...[cwd, "log", "--format=%H %s"],
          ...["--end-of-options", `${from}..${to}`],
        ),
      ).map((row) => ({ id: row.slice(0, 40), title: row.slice(41) })),
    // A commit by its ID, which can be short, and how many lines it adds and removes.
    async sizeOf(cwd: string, commit: string) {
      const shown = await ask(
        ...[cwd, "show", ...plainDiff],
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

    // Merges without a checkout. Without `base`, Git finds it. `paths` are the conflicts.
    async tryJoin(cwd: string, ours: string, theirs: string, base?: string) {
      const stdout = await ask(
        ...[cwd, "merge-tree", "--write-tree", "-z"],
        ...["--name-only", "--no-messages"],
        ...(base ? ["--merge-base=" + base] : []),
        ...[ours, theirs],
      ).catch((error: { code?: unknown; stdout?: string }) => {
        // Git has this code for a conflict, and then gives the files too.
        if (error.code !== 1 || !error.stdout) throw error;
        return error.stdout;
      });
      const [tree, ...paths] = fields(stdout);
      // Git adds the name of a side to a file that is a folder on the other one.
      const files = paths.map((path) => path.replace(/~[0-9a-f]{40,}$/, ""));
      return { tree, paths: [...new Set(files)] };
    },
    // A commit with these files, which no branch has. Gives its ID.
    commitJoin: async (cwd: string, tree: string, parents: string[]) =>
      (
        await run(
          cwd,
          [
            ...["commit-tree", "--no-gpg-sign", tree],
            ...parents.flatMap((parent) => ["-p", parent]),
            ...["-m", "Start from the code of earlier tasks"],
          ],
          { ...process.env, ...nobody },
        )
      ).stdout.trim(),
    // Keeps the start of a task until it is over, because no branch has to have it.
    async keepCommit(cwd: string, id: string, commit: string) {
      await ask(cwd, "update-ref", startRef(id), commit);
    },
    async dropCommit(cwd: string, id: string) {
      await ask(cwd, "update-ref", "-d", startRef(id));
    },
    hasMerges: async (cwd: string, from: string, to: string) =>
      !!(await ask(
        ...[cwd, "rev-list", "--merges", "--max-count=1", `${from}..${to}`],
      )),
    // The oldest first.
    marksOf: async (cwd: string, from: string, to: string) =>
      lines(
        await ask(
          ...[cwd, "log", "--reverse", "--no-show-signature"],
          ...["--format=%H%x00" + markFormat, `${from}..${to}`],
        ),
      ).map((row) => ({ id: row.slice(0, 40), mark: row.slice(41) })),
    markOf: async (cwd: string, commit: string) =>
      (
        await ask(
          ...[cwd, "log", "-1", "--no-show-signature"],
          ...["--format=" + markFormat, commit],
        )
      ).replace(/\n$/, ""),
  };
}
