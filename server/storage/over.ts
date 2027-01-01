import { openDatabase, type At } from "./database.ts";
import { z } from "zod";

const row = z.object({ agentId: z.string(), updatedAt: z.string() });

// The agents whose work is over, each with its last news. An older release does not read
// this table, so it needs no newer format.
export function openOver(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS "over" (
      agentId TEXT PRIMARY KEY, updatedAt TEXT NOT NULL
    ) STRICT;
  `);
  const every = db.kept('SELECT agentId, updatedAt FROM "over"', (rows) =>
    rows.map((r) => row.parse(r)),
  );
  return {
    close: () => db.close(),
    // By agent, the news that it was over with.
    all: () => new Map(every().map((r) => [r.agentId, r.updatedAt])),
    add(agents: { id: string; updatedAt: string }[]) {
      const insert = db.prepare('INSERT OR REPLACE INTO "over" VALUES (?,?)');
      for (const { id, updatedAt } of agents) insert.run(id, updatedAt);
    },
  };
}
