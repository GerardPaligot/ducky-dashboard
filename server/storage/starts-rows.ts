import { type DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { z } from "zod";

// How a restored copy and the database that it replaced are read and written.

export type Row = Record<string, SQLOutputValue>;

export const has = (db: DatabaseSync, table: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table);

export const recordOf = (row: Row): unknown =>
  JSON.parse(z.string().parse(row.record));

// The other release can have more columns.
export function insert(
  db: DatabaseSync,
  table: string,
  row: Row,
  or: "" | "OR REPLACE" = "",
) {
  const names = db
    .prepare("SELECT name FROM pragma_table_info(?)")
    .all(table)
    .map(({ name }) => String(name))
    .filter((name) => name in row);
  db.prepare(
    `INSERT ${or} INTO ${table} (${names.join()}) VALUES (${names.map(() => "?").join()})`,
  ).run(...names.map((name) => row[name]));
}
