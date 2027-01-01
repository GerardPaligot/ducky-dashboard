import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";

type Row = Record<string, unknown>;

export const recordOf = (row: Row): unknown =>
  JSON.parse(z.string().parse(row.record));

// The records of one table with the columns `id`, `projectId` and `record`. Each reader
// parses them again, because an older release can have written them.
export function recordsIn<T extends { id: string; projectId: string }>(
  db: DatabaseSync,
  name:
    | "learnedRules"
    | "lessons"
    | "compassProposals"
    | "compassTests"
    | "gardenLooks"
    | "gardenCleanups"
    | "ownQuestions"
    | "ownStarts",
  schema: z.ZodType<T>,
) {
  const parse = (row: Row) => schema.parse(recordOf(row));
  return {
    get(id: string): T | undefined {
      const row = db.prepare(`SELECT record FROM ${name} WHERE id=?`).get(id);
      return row && parse(row);
    },
    // The latest first.
    of: (projectId: string): T[] =>
      db
        .prepare(
          `SELECT record FROM ${name} WHERE projectId=? ORDER BY rowid DESC`,
        )
        .all(projectId)
        .map(parse),
    // The latest one of each project.
    list: (): T[] =>
      db
        .prepare(
          `SELECT record FROM ${name} WHERE rowid IN (SELECT max(rowid) FROM ${name} GROUP BY projectId) ORDER BY rowid`,
        )
        .all()
        .map(parse),
    add: (value: T) =>
      void db
        .prepare(`INSERT INTO ${name} VALUES (?,?,?)`)
        .run(value.id, value.projectId, JSON.stringify(value)),
    // For one that started nothing.
    remove: (id: string) =>
      void db.prepare(`DELETE FROM ${name} WHERE id=?`).run(id),
    save: (value: T) =>
      void db
        .prepare(`UPDATE ${name} SET record=? WHERE id=?`)
        .run(JSON.stringify(value), value.id),
  };
}
