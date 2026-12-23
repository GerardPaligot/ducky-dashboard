import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A checkout for tests. Import it first, because config.ts reads the variable once.
export const checkout = realpathSync(
  mkdtempSync(join(tmpdir(), "ducky-checkout-")),
);
for (const args of [
  ["init", "-q"],
  ["remote", "add", "origin", "git@github.com:example/android.git"],
  ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop"],
])
  execFileSync("git", args, { cwd: checkout });
process.env.DUCKY_REPOSITORY = checkout;

// For servers whose test does not watch for changes.
export const unwatched = {
  readPRState: async () => "OPEN" as const,
  sendPush: async () => true,
};
