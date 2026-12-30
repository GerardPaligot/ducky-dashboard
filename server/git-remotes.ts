import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lines } from "./git-joins.ts";

// What Ducky asks origin, and where a branch goes there. `git.ts` is the only file that starts
// Git, so it gives its runner. Nobody is there to type a password.

type Run = (
  cwd: string,
  args: string[],
  limits?: { timeout?: number; maxBuffer?: number },
) => Promise<{ stdout: string }>;

const heads = "refs/heads/";

// The settings of only the branches that name it, in the shared Git folder.
const pushFile = "ducky-push";
const pushSettings = "[push]\n\tdefault = upstream\n";

export function remotesOf(run: Run) {
  // Exit code 5 means that there was nothing to remove.
  const unset = (cwd: string, ...args: string[]) =>
    run(cwd, ["config", "--unset-all", ...args]).catch((error) => {
      if ((error as { code?: unknown }).code !== 5) throw error;
    });
  // It is there already, except the first time in a repository.
  const writeSettings = async (cwd: string) => {
    const { stdout } = await run(cwd, [
      ...["rev-parse", "--path-format=absolute", "--git-common-dir"],
    ]);
    const file = join(stdout.replace(/\n$/, ""), pushFile);
    await writeFile(file, pushSettings, { flag: "wx" }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
  };
  return {
    // The default branch that origin has now. Undefined when it names none.
    async remoteDefault(cwd: string) {
      const { stdout } = await run(
        cwd,
        ["ls-remote", "--symref", "origin", "HEAD"],
        { timeout: 30_000 },
      );
      return stdout.match(/^ref: refs\/heads\/(\S+)\tHEAD$/m)?.[1];
    },
    // The branches that origin has now, with their commits.
    async remoteBranches(cwd: string) {
      const { stdout } = await run(cwd, ["ls-remote", "--heads", "origin"], {
        timeout: 30_000,
        maxBuffer: 64 * 1024 * 1024,
      });
      return new Map(
        lines(stdout).map((row) => {
          const [commit, ref] = row.split("\t");
          return [ref.slice(heads.length), commit] as const;
        }),
      );
    },
    // Brings a branch of origin up to date.
    async fetchBranch(cwd: string, branch: string) {
      await run(
        cwd,
        [
          ...["fetch", "--no-tags", "--no-write-fetch-head"],
          ...["--no-recurse-submodules", "origin"],
          `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
        ],
        { timeout: 120_000 },
      );
    },
    // The same for a form, which waits less.
    async refreshBranch(cwd: string, branch: string) {
      await run(
        cwd,
        [
          ...["fetch", "--quiet", "--no-tags", "--no-write-fetch-head"],
          "origin",
          `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
        ],
        { timeout: 60_000 },
      );
    },
    // From now on, a push without a name goes from this local branch to that one of origin.
    // The setting is for this exact branch: a new worktree can follow the default branch, so
    // one for the whole repository could push there.
    async follow(cwd: string, local: string, remote: string) {
      await writeSettings(cwd);
      for (const [key, value] of [
        [`branch.${local}.remote`, "origin"],
        [`branch.${local}.merge`, heads + remote],
        [`includeIf.onbranch:${local}.path`, pushFile],
      ])
        await run(cwd, ["config", key, value]);
    },
    // Undoes it, so that a push without a name goes nowhere. An agent can have set the
    // branch with the same name itself, which stays.
    async unfollow(cwd: string, local: string) {
      const same = (heads + local).replace(/[.+*?()[\]{}|\\^$]/g, "\\$&");
      await unset(cwd, `branch.${local}.merge`, `!^${same}$`);
      await unset(cwd, `includeIf.onbranch:${local}.path`);
    },
  };
}
