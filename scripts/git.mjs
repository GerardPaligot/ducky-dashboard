// What the scripts ask Git.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));

// Throws when Git cannot answer.
export const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: Infinity,
    stdio: ["ignore", "pipe", "ignore"],
  });

// A release unpacks a commit in a folder without Git. That folder can be inside another
// repository, which knows nothing about these files.
export const isWorktree = () => existsSync(join(root, ".git"));

// A folder outside Git, the same for every worktree of this repository on this Mac. CI and
// a release have none, so they never wait and never reuse a result.
export function shared() {
  if (process.env.CI || !isWorktree()) return;
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  const id = createHash("sha256").update(realpathSync(common.trimEnd()));
  return join(homedir(), ".cache/ducky-checks", id.digest("hex").slice(0, 12));
}
