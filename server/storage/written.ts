import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { written, type Written } from "../../shared/schema/written.ts";
import { onThisMac, ownBots, raiseFormat, splits } from "./format.ts";

const toWritten = (row: Record<string, unknown>) =>
  written.parse(JSON.parse(z.string().parse(row.record)));

// What the owner wrote for the work of the projects without a task list.
export function openWritten(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS writtenWorks (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const get = (id: string): Written | undefined => {
    const row = db
      .prepare("SELECT record FROM writtenWorks WHERE id=?")
      .get(id);
    return row && toWritten(row);
  };
  return {
    get,
    list: (): Written[] =>
      db
        .prepare("SELECT record FROM writtenWorks ORDER BY rowid DESC")
        .all()
        .map(toWritten),
    save(value: Written) {
      raiseFormat(
        db,
        value.about || value.sources || value.fork
          ? ownBots
          : value.parent
            ? splits
            : onThisMac,
      );
      db.prepare(
        "INSERT INTO writtenWorks VALUES (?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
      ).run(value.id, JSON.stringify(value));
    },
    // A second end changes nothing.
    finish(id: string) {
      const known = get(id);
      if (known && !known.doneAt)
        this.save({ ...known, doneAt: new Date().toISOString() });
    },
    remove(id: string) {
      db.prepare("DELETE FROM writtenWorks WHERE id=?").run(id);
    },
    close: () => db.close(),
  };
}

export type WrittenWorks = ReturnType<typeof openWritten>;
