import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const row = z.object({ agentId: z.string(), updatedAt: z.string() });

// The agents whose work is over, each with its last news. An older release does not read
// this table, so it needs no newer format.
export function openOver(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS "over" (
      agentId TEXT PRIMARY KEY, updatedAt TEXT NOT NULL
    ) STRICT;
  `);
  return {
    close: () => db.close(),
    // By agent, the news that it was over with.
    all: () =>
      new Map(
        db
          .prepare('SELECT agentId, updatedAt FROM "over"')
          .all()
          .map((found) => {
            const { agentId, updatedAt } = row.parse(found);
            return [agentId, updatedAt];
          }),
      ),
    add(agents: { id: string; updatedAt: string }[]) {
      const insert = db.prepare('INSERT OR REPLACE INTO "over" VALUES (?,?)');
      for (const { id, updatedAt } of agents) insert.run(id, updatedAt);
    },
  };
}
