import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  confirmedText,
  type ConfirmedText,
} from "../../shared/schema/outside.ts";

const parse = (row: Record<string, unknown>): ConfirmedText =>
  confirmedText.parse(JSON.parse(z.string().parse(row.record)));

// The last text of each task from outside that the owner confirmed. An older release ignores
// this table.
export function openOutside(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS outsideTexts (
      taskId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  return {
    get(taskId: string) {
      const row = db
        .prepare("SELECT record FROM outsideTexts WHERE taskId=?")
        .get(taskId);
      return row && parse(row);
    },
    list: () =>
      db
        .prepare("SELECT record FROM outsideTexts ORDER BY rowid")
        .all()
        .map(parse),
    save: (value: ConfirmedText) =>
      void db
        .prepare(
          "INSERT INTO outsideTexts VALUES (?,?) ON CONFLICT(taskId) DO UPDATE SET record=excluded.record",
        )
        .run(value.taskId, JSON.stringify(value)),
    close: () => db.close(),
  };
}
