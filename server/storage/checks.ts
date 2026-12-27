import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { mergingOf } from "../../shared/final.ts";
import { merging, type Merging } from "../../shared/schema/checks.ts";

// Who merges in each checkout, and which check each key belongs to. In tables of their
// own, because an older release cannot read a workflow with another field.
export function openChecks(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS merging (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS checkKeys (
      requestId TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE
    ) STRICT;
  `);
  const list = (): Merging[] =>
    db
      .prepare("SELECT record FROM merging ORDER BY rowid")
      .all()
      .map((row) => merging.parse(JSON.parse(z.string().parse(row.record))));
  const of = (sourceId: string) => mergingOf(list(), sourceId);
  const save = (value: Merging) =>
    db
      .prepare(
        "INSERT INTO merging VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET record=excluded.record",
      )
      .run(value.sourceId, JSON.stringify(value));
  return {
    merging: list,
    mergingOf: of,
    setMerger(sourceId: string, by: Merging["by"]) {
      const known = of(sourceId);
      // Choosing it once more must not cancel the answers since the first time.
      if (known.by === by) return;
      const since = by === "lead" ? new Date().toISOString() : undefined;
      save({ ...known, by, since });
    },
    setGuarded: (sourceId: string, guarded: string[]) =>
      save({ ...of(sourceId), guarded }),
    // Only the hash, so the database cannot give a key away. A start that is tried again
    // has a new key.
    saveKey(requestId: string, hash: string) {
      db.prepare("INSERT OR REPLACE INTO checkKeys VALUES (?,?)").run(
        requestId,
        hash,
      );
    },
    checkOf(hash: string): string | undefined {
      const row = db
        .prepare("SELECT requestId FROM checkKeys WHERE hash=?")
        .get(hash);
      return row && z.string().parse(row.requestId);
    },
    close: () => db.close(),
  };
}
