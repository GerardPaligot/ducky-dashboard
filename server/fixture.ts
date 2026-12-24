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

// For servers whose test does not watch for changes or need unlisted branches.
export const unwatched = {
  forgetTasks: () => {},
  readPRState: async () => "OPEN" as const,
  readMerge: async () => ({
    title: "",
    state: "OPEN" as const,
    base: "develop",
  }),
  readBranchPRs: async () => [],
  readPublished: async () => ({
    heads: new Map(),
    branches: new Map(),
    pushed: new Set<string>(),
  }),
  readBranch: async () => ({ pushed: true }),
  readCommenter: async () => ({
    account: "sample-owner",
    audience: "public" as const,
  }),
  sendPush: async () => true,
};

// GitHub's answer for the commits of main, newest first. Each is a day older.
export const mainAnswer = (
  commits: {
    oid: string;
    state?: string | null;
    parent?: string;
    pr?: string;
    title?: string;
    services?: string;
    gateway?: string;
  }[],
) => ({
  data: {
    repository: {
      object: {
        history: {
          nodes: commits.map((c, i) => ({
            oid: c.oid,
            committedDate: `2026-01-${String(commits.length - i + 1).padStart(2, "0")}T10:00:00Z`,
            messageHeadline: c.title ?? "Commit",
            parents: {
              nodes: [c.parent ?? commits[i + 1]?.oid]
                .filter((oid) => oid)
                .map((oid) => ({ oid })),
            },
            statusCheckRollup: c.state ? { state: c.state } : null,
            associatedPullRequests: {
              nodes: c.pr
                ? [
                    {
                      title: c.pr,
                      url: "https://github.com/example/ducky/pull/" + (i + 1),
                      mergedAt: "2026-01-01T10:00:00Z",
                    },
                  ]
                : [],
            },
            services: c.services ? { oid: c.services } : null,
            gateway: c.gateway ? { oid: c.gateway } : null,
          })),
        },
      },
    },
  },
});
