import { folder } from "../testing/folder.ts";
import { memory } from "./repositories.fixture.ts";
import { withPaths } from "../shared/history.ts";

// An answer as the page reads it, which gets back the paths that are sent once.
export async function asPage(response: Response) {
  const body = await response.json();
  return body.agents ? withPaths(body) : body;
}

// A checkout for tests.
export const checkout = folder("checkout");
memory.init(checkout, "git@github.com:example/android.git");
memory.setDefault(checkout, "develop");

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

// The code service's answer for the commits of main, newest first. Each is a day older.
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
