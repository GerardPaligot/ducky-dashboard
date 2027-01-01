import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { type StarRequest } from "../../shared/schema/stars.ts";

// The projects that the owner starred. In a table of their own, because an older
// release ignores it.
export function openStars(path: At) {
  const db = openDatabase(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS stars (projectId TEXT PRIMARY KEY) STRICT",
  );
  const remove = (projectId: string) =>
    void db.prepare("DELETE FROM stars WHERE projectId=?").run(projectId);
  const every = db.kept("SELECT projectId FROM stars", (rows) =>
    rows.map((row) => z.string().parse(row.projectId)),
  );
  return {
    list: () => every(),
    set({ projectId, starred }: StarRequest) {
      if (starred)
        db.prepare("INSERT OR IGNORE INTO stars VALUES (?)").run(projectId);
      else remove(projectId);
    },
    remove: (projectIds: string[]) => projectIds.forEach(remove),
    close: () => db.close(),
  };
}
