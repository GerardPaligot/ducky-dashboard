import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { answering, type Answering } from "../../shared/schema/blocks.ts";

// The owner answers again, where somebody else did.
export const takeBack = (db: DatabaseSync, sourceId: string) =>
  void db
    .prepare(
      "UPDATE answering SET record=json_set(record, '$.by', 'you') WHERE sourceId=?",
    )
    .run(sourceId);

// Who answers a blocked agent in each checkout. In a table of its own, because an older
// release cannot read a workflow with another field.
export function openAnswering(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS answering (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  return {
    list: (): Answering[] =>
      db
        .prepare("SELECT record FROM answering ORDER BY rowid")
        .all()
        .map((row) =>
          answering.parse(JSON.parse(z.string().parse(row.record))),
        ),
    set: (value: Answering) =>
      void db
        .prepare("INSERT OR REPLACE INTO answering VALUES (?,?)")
        .run(value.sourceId, JSON.stringify(value)),
    close: () => db.close(),
  };
}
