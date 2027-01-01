import { createRows } from "./parsed.ts";
import { type Database } from "./database.ts";
import { z } from "zod";

type Row = Record<string, unknown>;

export const recordOf = (row: Row): unknown =>
  JSON.parse(z.string().parse(row.record));

// The records of one table with the columns `id`, `projectId` and `record`. Each record is
// checked once, and again only after it changed, because an older release can have written it.
export function recordsIn<T extends { id: string; projectId: string }>(
  db: Database,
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
  const toRecords = createRows(schema);
  const latest = db.kept(
    `SELECT id, record FROM ${name} WHERE rowid IN (SELECT max(rowid) FROM ${name} GROUP BY projectId) ORDER BY rowid`,
    toRecords,
  );
  const one = db.kept(`SELECT id, record FROM ${name} WHERE id=?`, toRecords);
  const own = db.kept(
    `SELECT id, record FROM ${name} WHERE projectId=? ORDER BY rowid DESC`,
    toRecords,
  );
  return {
    toRecords,
    get: (id: string): T | undefined => one(id)[0],
    // The latest first.
    of: (projectId: string): T[] => own(projectId),
    // The latest one of each project.
    list: (): T[] => latest(),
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
