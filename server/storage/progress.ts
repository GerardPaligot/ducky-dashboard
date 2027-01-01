import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";

// The agents that the owner marked as finished, and the pull requests that each
// agent had while they were open. A merge can remove what linked them. Also what the
// reviews of the security said, because the agent can answer something else later.
export function openProgress(path: At) {
  const db = openDatabase(path);
  // `updatedAt` is the date of the agent, and `worktree` what its worktree had, when
  // Ducky last saw them unchanged.
  db.exec(`
    CREATE TABLE IF NOT EXISTS finished (
      agentId TEXT PRIMARY KEY, updatedAt TEXT NOT NULL, worktree TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentPulls (
      agentId TEXT NOT NULL, url TEXT NOT NULL, PRIMARY KEY (agentId, url)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS olderProblems (
      requestId TEXT PRIMARY KEY, found INTEGER NOT NULL
    ) STRICT;
  `);
  const ends = db.kept(
    "SELECT *, agentId AS id FROM finished",
    createRows(
      z.object({
        agentId: z.string(),
        updatedAt: z.string(),
        worktree: z.string().nullable(),
      }),
    ),
  );
  const pulls = db.kept(
    "SELECT *, rowid AS id FROM agentPulls",
    createRows(z.object({ agentId: z.string(), url: z.string() })),
  );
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
    marks: () => new Map(ends().map((row) => [row.agentId, row])),
    rememberPull(agentId: string, url: string) {
      db.prepare("INSERT OR IGNORE INTO agentPulls VALUES (?,?)").run(
        agentId,
        url.toLowerCase(),
      );
    },
    knownPulls() {
      const known = new Map<string, string[]>();
      for (const { agentId, url } of pulls())
        known.set(agentId, [...(known.get(agentId) ?? []), url]);
      return known;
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
