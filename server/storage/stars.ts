import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type StarRequest } from "../../shared/schema/stars.ts";

// The projects that the owner starred. In a table of their own, because an older
// release ignores it.
export function openStars(path: string) {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS stars (projectId TEXT PRIMARY KEY) STRICT",
  );
  const remove = (projectId: string) =>
    void db.prepare("DELETE FROM stars WHERE projectId=?").run(projectId);
  return {
    list: () =>
      db
        .prepare("SELECT projectId FROM stars")
        .all()
        .map((row) => z.string().parse(row.projectId)),
    set({ projectId, starred }: StarRequest) {
      if (starred)
        db.prepare("INSERT OR IGNORE INTO stars VALUES (?)").run(projectId);
      else remove(projectId);
    },
    remove: (projectIds: string[]) => projectIds.forEach(remove),
    close: () => db.close(),
  };
}
