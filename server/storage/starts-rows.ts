import { type DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { z } from "zod";
import { run, type Run } from "../../shared/schema/workflows.ts";

// What the parts of a restore share.

export type Row = Record<string, SQLOutputValue>;

export const has = (db: DatabaseSync, table: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table);

export const recordOf = (row: Row): unknown =>
  JSON.parse(z.string().parse(row.record));

// The workflows that can still start something, also when the owner resumes them.
export const liveRuns = (db: DatabaseSync): Run[] =>
  !has(db, "workflowRuns")
    ? []
    : db
        .prepare(
          "SELECT record FROM workflowRuns WHERE json_extract(record, '$.dismissed') IS NULL",
        )
        .all()
        .map((row) => run.parse(recordOf(row)))
        .filter(
          ({ next, state }) =>
            state.kind !== "ready" || !!next.conflicts || !!next.final,
        );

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
