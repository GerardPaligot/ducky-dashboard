import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import {
  confirmedText,
  type ConfirmedText,
} from "../../shared/schema/outside.ts";

const parse = (row: Record<string, unknown>): ConfirmedText =>
  confirmedText.parse(JSON.parse(z.string().parse(row.record)));

// The last text of each task from outside that the owner confirmed. An older release ignores
// this table.
export function openOutside(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS outsideTexts (
      taskId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const every = db.kept(
    "SELECT taskId AS id, record FROM outsideTexts ORDER BY rowid",
    createRows(confirmedText),
  );
  return {
    get(taskId: string) {
      const row = db
        .prepare("SELECT record FROM outsideTexts WHERE taskId=?")
        .get(taskId);
      return row && parse(row);
    },
    list: () => every(),
    save: (value: ConfirmedText) =>
      void db
        .prepare(
          "INSERT INTO outsideTexts VALUES (?,?) ON CONFLICT(taskId) DO UPDATE SET record=excluded.record",
        )
        .run(value.taskId, JSON.stringify(value)),
    close: () => db.close(),
  };
}
