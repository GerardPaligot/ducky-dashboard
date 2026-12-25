import { DatabaseSync } from "node:sqlite";
import { mergeMethod, type MergeMethod } from "../../shared/schema/merges.ts";

// How the owner last merged in each repository.
export function openMerges(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS merges (
      repository TEXT PRIMARY KEY, method TEXT NOT NULL
    ) STRICT;
  `);
  const read = db.prepare("SELECT method FROM merges WHERE repository=?");
  return {
    lastMethod: (repository: string): MergeMethod | undefined =>
      mergeMethod.safeParse(read.get(repository.toLowerCase())?.method).data,
    rememberMethod(repository: string, method: MergeMethod) {
      db.prepare(
        "INSERT INTO merges (repository,method) VALUES (?,?) ON CONFLICT(repository) DO UPDATE SET method=excluded.method",
      ).run(repository.toLowerCase(), method);
    },
    close: () => db.close(),
  };
}
