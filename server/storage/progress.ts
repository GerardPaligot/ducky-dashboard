import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

// The agents that the owner marked as finished, and the pull requests that each
// agent had while they were open. A merge can remove what linked them. Also what the
// reviews of the security said, because the agent can answer something else later.
export function openProgress(path: string) {
  const db = new DatabaseSync(path);
  // `updatedAt` is the date of the agent, and `worktree` what its worktree had, when
  // Ducky last saw them unchanged.
  db.exec(`
    CREATE TABLE IF NOT EXISTS finished (
      agentId TEXT PRIMARY KEY, updatedAt TEXT NOT NULL, worktree TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentPulls (
      agentId TEXT NOT NULL, url TEXT NOT NULL, PRIMARY KEY (agentId, url)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS branchPulls (
      repository TEXT NOT NULL, branch TEXT NOT NULL, urls TEXT NOT NULL,
      state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repository, branch)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS olderProblems (
      requestId TEXT PRIMARY KEY, found INTEGER NOT NULL
    ) STRICT;
  `);
  return {
    mark(agentId: string, updatedAt: string, worktree?: string) {
      db.prepare("INSERT OR REPLACE INTO finished VALUES (?,?,?)").run(
        agentId,
        updatedAt,
        worktree ?? null,
      );
    },
    unmark(agentId: string) {
      db.prepare("DELETE FROM finished WHERE agentId=?").run(agentId);
    },
    marks: () =>
      new Map(
        z
          .array(
            z.object({
              agentId: z.string(),
              updatedAt: z.string(),
              worktree: z.string().nullable(),
            }),
          )
          .parse(db.prepare("SELECT * FROM finished").all())
          .map((row) => [row.agentId, row]),
      ),
    rememberPull(agentId: string, url: string) {
      db.prepare("INSERT OR IGNORE INTO agentPulls VALUES (?,?)").run(
        agentId,
        url.toLowerCase(),
      );
    },
    knownPulls() {
      const known = new Map<string, string[]>();
      for (const { agentId, url } of z
        .array(z.object({ agentId: z.string(), url: z.string() }))
        .parse(db.prepare("SELECT * FROM agentPulls").all()))
        known.set(agentId, [...(known.get(agentId) ?? []), url]);
      return known;
    },
    // What the last search for the pull requests of a branch found.
    branchPulls(repository: string, branch: string) {
      const row = db
        .prepare("SELECT * FROM branchPulls WHERE repository=? AND branch=?")
        .get(repository.toLowerCase(), branch);
      if (!row) return;
      const { urls, state, at } = z
        .object({ urls: z.string(), state: z.string(), at: z.number() })
        .parse(row);
      return { urls: z.array(z.string()).parse(JSON.parse(urls)), state, at };
    },
    rememberBranchPulls(
      repository: string,
      branch: string,
      { urls, state, at }: { urls: string[]; state: string; at: number },
    ) {
      db.prepare("INSERT OR REPLACE INTO branchPulls VALUES (?,?,?,?,?)").run(
        repository.toLowerCase(),
        branch,
        JSON.stringify(urls),
        state,
        at,
      );
    },
    // What a review of the security said last about problems from before its pull request.
    // Never its text.
    saidOlder(requestId: string): boolean | undefined {
      const row = db
        .prepare("SELECT found FROM olderProblems WHERE requestId=?")
        .get(requestId);
      return row && row.found === 1;
    },
    rememberOlder(requestId: string, found: boolean) {
      db.prepare("INSERT OR REPLACE INTO olderProblems VALUES (?,?)").run(
        requestId,
        Number(found),
      );
    },
    close: () => db.close(),
  };
}
