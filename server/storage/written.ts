import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { written, type Written } from "../../shared/schema/written.ts";
import { onThisMac, ownBots, raiseFormat, splits } from "./format.ts";

// What the owner wrote for the work of the projects without a task list.
export function openWritten(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS writtenWorks (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const toWorks = createRows(written);
  const one = db.kept(
    "SELECT id, record FROM writtenWorks WHERE id=?",
    toWorks,
  );
  const every = db.kept(
    "SELECT id, record FROM writtenWorks ORDER BY rowid DESC",
    toWorks,
  );
  const get = (id: string): Written | undefined => one(id)[0];
  return {
    get,
    list: (): Written[] => every(),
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
