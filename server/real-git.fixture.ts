import { folder } from "../testing/folder.ts";
import { execFileSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Author } from "./repositories.fixture.ts";

// The real Git, for the few test files that `testing/git.ts` lists.

export const run = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
    { cwd, stdio: "pipe", encoding: "utf8" },
  ).trim();

const originHead = "refs/remotes/origin/HEAD";

// What a test does to a repository, as with the ones in memory.
export const realAuthor: Author = {
  init(path, origin) {
    execFileSync("git", ["init", "-q", "-b", "main", path]);
    if (origin) run(path, "remote", "add", "origin", origin);
  },
  add: (cwd, ...paths) =>
    void run(cwd, "add", "-A", "--", ...(paths.length ? paths : ["."])),
  commit(cwd, message = "Work", at) {
    const env =
      at === undefined
        ? process.env
        : { ...process.env, GIT_COMMITTER_DATE: `@${at} +0000` };
    execFileSync(
      "git",
      [
        ...["-c", "user.name=T", "-c", "user.email=t@example.com"],
        ...["commit", "-q", "--allow-empty", "-m", message],
      ],
      { cwd, env, stdio: "pipe" },
    );
    return run(cwd, "rev-parse", "HEAD");
  },
  commitOn: (cwd, parent, message = "Work") =>
    run(
      cwd,
      ...["commit-tree", parent + "^{tree}", "-p", parent, "-m", message],
    ),
  id: (cwd, name = "HEAD") =>
    run(cwd, "rev-parse", "--verify", name + "^{commit}"),
  commits: (cwd) => run(cwd, "rev-list", "--all").split("\n").sort(),
  branchOf: (cwd) => run(cwd, "branch", "--show-current"),
  setRef: (cwd, ref, commit) => void run(cwd, "update-ref", ref, commit),
  deleteRef: (cwd, ref) => void run(cwd, "update-ref", "-d", ref),
  setOrigin(cwd, url) {
    if (url === null) run(cwd, "remote", "remove", "origin");
    else if (run(cwd, "remote")) run(cwd, "config", "remote.origin.url", url);
    else run(cwd, "remote", "add", "origin", url);
  },
  setDefault: (cwd, branch) =>
    void (branch === null
      ? run(cwd, "symbolic-ref", "--delete", originHead)
      : run(cwd, "symbolic-ref", originHead, "refs/remotes/origin/" + branch)),
  // Every address leads to the folder, through a command that stands for ssh.
  connect(cwd, remote) {
    const ssh = join(folder("ssh"), "ssh");
    writeFileSync(
      ssh,
      remote === null
        ? "#!/bin/sh\nexit 1\n"
        : `#!/bin/sh\nexec git-upload-pack "${remote}"\n`,
    );
    chmodSync(ssh, 0o755);
    run(cwd, "config", "core.sshCommand", ssh);
  },
  fetch: (cwd) => void run(cwd, "fetch", "-q", "origin"),
  addWorktree(cwd, path, on) {
    const how =
      typeof on === "string"
        ? [path, on]
        : "create" in on
          ? ["-b", on.create, path, ...(on.from ? [on.from] : [])]
          : ["--detach", path, on.detach];
    run(cwd, "worktree", "add", "-q", ...how);
  },
  cloneBare: (from, path) =>
    void execFileSync("git", ["clone", "-q", "--bare", from, path]),
  removeWorktree: (cwd, path) =>
    void run(cwd, "worktree", "remove", "--force", path),
  lock: (cwd, path) => void run(cwd, "worktree", "lock", path),
  branch: (cwd, name, at) => void run(cwd, "branch", name, ...(at ? [at] : [])),
  renameBranch: (cwd, name) => void run(cwd, "branch", "-m", name),
  checkout(cwd, to) {
    const how =
      typeof to === "string"
        ? [to]
        : "create" in to
          ? ["-b", to.create]
          : ["--detach", to.detach];
    run(cwd, "checkout", "-q", ...how);
  },
  merge(cwd, name) {
    run(cwd, "merge", "-q", "--no-ff", "-m", "Merge " + name, name);
    return run(cwd, "rev-parse", "HEAD");
  },
  reset: (cwd, name) => void run(cwd, "reset", "-q", "--hard", name),
  join: (cwd, name) => realAuthor.merge(cwd, name),
  replay(cwd, onto, start) {
    run(cwd, "rebase", "-q", "--onto", onto, start);
    return run(cwd, "rev-parse", "HEAD");
  },
  textOf: (cwd, id) =>
    execFileSync("git", ["cat-file", "blob", id], { cwd, encoding: "utf8" }),
};

// Ducky compares tasks without the variables of `git.test.ts`, so this Git sets them again. Until the
// answer of this is called.
export function ignoreSettings() {
  const { PATH } = process.env;
  const bin = folder("plain-git");
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 PATH="${PATH}"
exec git "$@"
`,
    { mode: 0o755 },
  );
  process.env.PATH = bin + ":" + PATH;
  return () => void (process.env.PATH = PATH);
}
