import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  orchestratorId,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";

const folder = z.object({
  // The checkout, with the prefix of its computer.
  root: z.string(),
  tool: orchestratorId,
  // The one that the tool made it with. It is saved before the tool is asked.
  branch: z.string(),
  // The real path. Null until the tool answered.
  path: z.string().nullable(),
  createdAt: z.string(),
});

export type ReadingFolder = z.infer<typeof folder>;

// The worktree of each checkout where the looks at a whole project read.
export function openReading(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS reading_folders (
      root TEXT NOT NULL, tool TEXT NOT NULL, branch TEXT NOT NULL,
      path TEXT, createdAt TEXT NOT NULL,
      PRIMARY KEY (root, tool)
    ) STRICT;
  `);
  const parse = (row: unknown) => (row ? folder.parse(row) : undefined);
  return {
    of: (root: string, tool: OrchestratorId) =>
      parse(
        db
          .prepare("SELECT * FROM reading_folders WHERE root=? AND tool=?")
          .get(root, tool),
      ),
    at: (path: string) =>
      parse(db.prepare("SELECT * FROM reading_folders WHERE path=?").get(path)),
    save({ branch, createdAt, path, root, tool }: ReadingFolder) {
      db.prepare(
        `INSERT OR REPLACE INTO reading_folders
          (root, tool, branch, path, createdAt) VALUES (?,?,?,?,?)`,
      ).run(root, tool, branch, path, createdAt);
    },
    forget(root: string, tool: OrchestratorId) {
      db.prepare("DELETE FROM reading_folders WHERE root=? AND tool=?").run(
        root,
        tool,
      );
    },
    forgetPath(path: string) {
      db.prepare("DELETE FROM reading_folders WHERE path=?").run(path);
    },
    list: (): ReadingFolder[] =>
      db
        .prepare("SELECT * FROM reading_folders")
        .all()
        .map((row) => folder.parse(row)),
    close: () => db.close(),
  };
}
