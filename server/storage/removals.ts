import { openDatabase, type At } from "./database.ts";
import {
  worktreeRun,
  type WorktreeRun,
} from "../../shared/schema/worktrees.ts";

// The last removal of worktrees, so that its result is still there after a restart.
export function openRemovals(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS removals (
      only INTEGER PRIMARY KEY CHECK (only = 1), record TEXT NOT NULL
    ) STRICT;
  `);
  const write = db.prepare(
    "INSERT INTO removals VALUES (1,?) ON CONFLICT(only) DO UPDATE SET record=excluded.record",
  );
  return {
    last(): WorktreeRun | undefined {
      const row = db.prepare("SELECT record FROM removals").get();
      // Only a result to show, so one from another version is no reason to fail.
      return row && worktreeRun.safeParse(JSON.parse(String(row.record))).data;
    },
    save: (run: WorktreeRun) => void write.run(JSON.stringify(run)),
    forget: () => db.exec("DELETE FROM removals"),
    close: () => db.close(),
  };
}
