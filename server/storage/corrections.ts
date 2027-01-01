import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { transaction } from "./transaction.ts";

const row = z.object({
  id: z.string(),
  never: z.int().transform((n) => n === 1),
  read: z.int().transform((n) => n === 1),
});

// What became of the corrections of the owner. Never their words, which stay in the work
// where they were written. An older release ignores this table.
export function openCorrections(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ownCorrections (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, never INTEGER NOT NULL,
      "read" INTEGER NOT NULL
    ) STRICT;
  `);
  return {
    // Those with "Never again", and those that an agent read.
    of: (projectId: string) =>
      new Map(
        db
          .prepare(
            'SELECT id, never, "read" FROM ownCorrections WHERE projectId=?',
          )
          .all(projectId)
          .map((found) => {
            const { id, ...marks } = row.parse(found);
            return [id, marks] as const;
          }),
      ),
    setNever: (projectId: string, id: string, on: boolean) =>
      void db
        .prepare(
          `INSERT INTO ownCorrections VALUES (?,?,?,0)
            ON CONFLICT(id) DO UPDATE SET never=excluded.never`,
        )
        .run(id, projectId, on ? 1 : 0),
    markRead: (projectId: string, ids: string[]) =>
      transaction(db, () =>
        ids.forEach((id) =>
          db
            .prepare(
              `INSERT INTO ownCorrections VALUES (?,?,0,1)
                ON CONFLICT(id) DO UPDATE SET "read"=1`,
            )
            .run(id, projectId),
        ),
      ),
    close: () => db.close(),
  };
}

export type Corrections = ReturnType<typeof openCorrections>;
