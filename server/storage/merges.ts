import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { mergeMethod, type MergeMethod } from "../../shared/schema/merges.ts";

// How the owner last merged in each repository, and when Ducky last asked for a merge there.
export function openMerges(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS merges (
      repository TEXT PRIMARY KEY, method TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS mergeTimes (
      repository TEXT PRIMARY KEY, at TEXT NOT NULL
    ) STRICT;
  `);
  const read = db.prepare("SELECT method FROM merges WHERE repository=?");
  const askedAt = db.kept(
    "SELECT at FROM mergeTimes WHERE repository=?",
    (rows) => rows.map((row) => z.string().parse(row.at)),
  );
  return {
    lastMethod: (repository: string): MergeMethod | undefined =>
      mergeMethod.safeParse(read.get(repository.toLowerCase())?.method).data,
    rememberMethod(repository: string, method: MergeMethod) {
      db.prepare(
        "INSERT INTO merges (repository,method) VALUES (?,?) ON CONFLICT(repository) DO UPDATE SET method=excluded.method",
      ).run(repository.toLowerCase(), method);
    },
    // Before the answer, because it can get lost after the code service merged.
    asked(repository: string) {
      db.prepare("INSERT OR REPLACE INTO mergeTimes VALUES (?,?)").run(
        repository.toLowerCase(),
        new Date().toISOString(),
      );
    },
    lastAt: (repository: string): string | undefined =>
      askedAt(repository.toLowerCase())[0],
    close: () => db.close(),
  };
}
