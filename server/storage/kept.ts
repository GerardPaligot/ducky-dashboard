import { openDatabase, type At } from "./database.ts";
import { z } from "zod";

// `root` is the first worktree that Git lists in the repository.
const mark = z.object({ id: z.string(), root: z.string() });

export type Mark = z.infer<typeof mark>;

// The worktrees that the owner chose to keep.
export function openKept(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS kept_worktrees (
      id TEXT PRIMARY KEY, root TEXT NOT NULL
    ) STRICT;
  `);
  return {
    keep({ id, root }: Mark) {
      db.prepare("INSERT OR REPLACE INTO kept_worktrees VALUES (?,?)").run(
        id,
        root,
      );
    },
    forget(id: string) {
      db.prepare("DELETE FROM kept_worktrees WHERE id=?").run(id);
    },
    has: (id: string) =>
      !!db.prepare("SELECT 1 FROM kept_worktrees WHERE id=?").get(id),
    list: (): Mark[] =>
      db
        .prepare("SELECT * FROM kept_worktrees")
        .all()
        .map((row) => mark.parse(row)),
    close: () => db.close(),
  };
}
