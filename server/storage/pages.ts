// The last pages, so that the first one after a restart is there at once. They are in a
// file of their own, because the main database is copied each day and before each
// release, and they can be read again at any time.
import { DatabaseSync } from "node:sqlite";

const fileFor = (dbPath: string) =>
  dbPath.replace(/(\.sqlite)?$/, "-pages.sqlite");

// The pages of the projects that were opened last. The overview is kept too.
const most = 8;

const overview = "overview";

function open(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS pages (key TEXT PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL) STRICT",
    );
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Without a path, or with a file that is damaged, nothing outlives the server.
export function openPages(dbPath?: string) {
  let db: DatabaseSync;
  try {
    db = open(dbPath ? fileFor(dbPath) : ":memory:");
  } catch {
    db = open(":memory:");
  }
  return {
    get(key: string): { at: number; text: string } | undefined {
      const row = db.prepare("SELECT at, text FROM pages WHERE key=?").get(key);
      return row && { at: Number(row.at), text: String(row.text) };
    },
    save(key: string, text: string, at: number) {
      db.prepare(
        "INSERT INTO pages VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET at=excluded.at, text=excluded.text",
      ).run(key, at, text);
      db.prepare(
        `DELETE FROM pages WHERE key<>$overview AND key NOT IN
          (SELECT key FROM pages WHERE key<>$overview ORDER BY at DESC LIMIT ${most})`,
      ).run({ overview });
    },
    // A project that left Ducky.
    forget(keys: string[]) {
      for (const key of keys)
        db.prepare("DELETE FROM pages WHERE key=?").run(key);
    },
    keys: () =>
      db
        .prepare("SELECT key FROM pages WHERE key<>?")
        .all(overview)
        .map((row) => String(row.key)),
    close: () => db.close(),
  };
}
