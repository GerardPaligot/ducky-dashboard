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

// What Paseo answers about its providers. `claude-personal` is a second account.
export function paseoProviders(args: string[], signedOut: string[] = []) {
  const names = {
    claude: "Claude Code",
    codex: "Codex",
    "claude-personal": "Claude Code",
    "opencode-local": "OpenCode",
  };
  if (args[1] === "ls")
    return Object.keys(names).map((provider) => ({
      provider,
      label: "My " + provider,
      status: "available",
      enabled: "Enabled",
    }));
  const provider = args[2] as keyof typeof names;
  return {
    provider,
    diagnostic: `${names[provider]}\n  Auth: {\n  "loggedIn": ${!signedOut.includes(provider)},\n  "email": "private@example.com"\n}`,
  };
}

// For servers whose test does not watch for changes.
export const unwatched = {
  readPRState: async () => "OPEN" as const,
  sendPush: async () => true,
};
