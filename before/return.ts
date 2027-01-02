// What a return to a version without the command in its prompts changes in the database, while
// Ducky is stopped. See `README.md` for when it goes.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { commandBlank } from "../shared/call.ts";
import { asCurl } from "./prompts.ts";

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

// Each text column, because a prompt is in the record of a start, a plan, a design and more.
export const textColumns = (db: DatabaseSync) =>
  db
    .prepare(
      `SELECT t.name AS "table", c.name AS "column" FROM sqlite_master t, pragma_table_info(t.name) c
       WHERE t.type = 'table' AND t.name NOT LIKE 'sqlite_%' AND c.type = 'TEXT'`,
    )
    .all()
    .map(({ column, table }) => ({
      column: quoted(String(column)),
      table: quoted(String(table)),
    }));

// A record is JSON, whose quotes differ from those of the prompt in it.
export function changed(text: string, change: (prompt: string) => string) {
  try {
    return JSON.stringify(
      JSON.parse(text, (_, value: unknown) =>
        typeof value === "string" ? change(value) : value,
      ),
    );
  } catch {
    return change(text);
  }
}

export function giveCurl(dbPath: string) {
  // Opening it would create it.
  if (!existsSync(dbPath)) return;
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  try {
    db.exec("BEGIN IMMEDIATE");
    for (const { column, table } of textColumns(db)) {
      const rows = db
        .prepare(
          `SELECT ${column} AS text FROM ${table} WHERE instr(${column}, ?)`,
        )
        .all(commandBlank);
      const save = db.prepare(
        `UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`,
      );
      for (const { text } of rows)
        save.run(changed(String(text), asCurl), text);
    }
    db.exec("COMMIT");
  } finally {
    // Without the commit, nothing stays.
    db.close();
  }
}
