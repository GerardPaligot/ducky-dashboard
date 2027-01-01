import { z } from "zod";
import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { activity, type Activity } from "../../shared/schema/activity.ts";
import { type Found, type Seen } from "../activity.ts";
import { anyTool, endings, quotaNews, raiseFormat, repairs } from "./format.ts";

const keptDays = 7;

const shown = 100;

export function openActivity(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
      kind TEXT NOT NULL, item TEXT NOT NULL, title TEXT NOT NULL, url TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS seen (
      id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL
    ) STRICT;
  `);
  if (
    !db
      .prepare(
        "SELECT 1 FROM pragma_table_info('activity') WHERE name='detail'",
      )
      .get()
  )
    db.exec("ALTER TABLE activity ADD COLUMN detail TEXT");
  const last = db.kept(
    "SELECT * FROM activity ORDER BY id DESC LIMIT ?",
    createRows(
      z.looseObject({}).transform((row) =>
        activity.parse({
          ...row,
          url: row.url ?? undefined,
          detail: row.detail ?? undefined,
        }),
      ),
    ),
  );
  return {
    seen(): Seen | undefined {
      const row = db.prepare("SELECT value FROM seen").get();
      return row && (JSON.parse(row.value as string) as Seen);
    },
    // Both or neither, or a crash would lose or repeat the changes.
    save(seen: Seen, found: Found[]) {
      const now = Date.now();
      db.exec("BEGIN IMMEDIATE");
      try {
        const add = db.prepare(
          "INSERT INTO activity (at,kind,item,title,url,detail) VALUES (?,?,?,?,?,?)",
        );
        for (const f of found)
          add.run(
            new Date(now).toISOString(),
            f.kind,
            f.item,
            f.title,
            f.url ?? null,
            f.detail ?? null,
          );
        if (found.some((f) => f.kind === "project-missing")) raiseFormat(db, 2);
        if (found.some((f) => f.kind === "design-ready")) raiseFormat(db, 7);
        if (
          found.some((f) =>
            ["workflow-asks", "workflow-merged"].includes(f.kind),
          )
        )
          raiseFormat(db, 11);
        if (
          found.some((f) => ["result-ready", "task-completed"].includes(f.kind))
        )
          raiseFormat(db, endings);
        if (found.some((f) => f.kind.startsWith("main-")))
          raiseFormat(db, repairs);
        if (found.some((f) => f.kind === "quota-waiting"))
          raiseFormat(db, quotaNews);
        if (found.some((f) => f.kind === "tool-missing"))
          raiseFormat(db, anyTool);
        db.prepare("DELETE FROM activity WHERE at<?").run(
          new Date(now - keptDays * 86400000).toISOString(),
        );
        db.prepare("INSERT OR REPLACE INTO seen VALUES (1,?)").run(
          JSON.stringify(seen),
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    list: (): Activity[] => last(shown),
    close: () => db.close(),
  };
}
