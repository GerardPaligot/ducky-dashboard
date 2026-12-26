// What the scripts ask Git.
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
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
