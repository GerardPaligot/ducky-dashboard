// The last pages, so that the first one after a restart is there at once, and the last
// list of each project and state of each default branch. They are in a file of their own,
// because the main database is copied each day and before each release, and they can be
// read again at any time.
import { openDatabase, type Database } from "./database.ts";

const fileFor = (dbPath: string) =>
  dbPath.replace(/(\.sqlite)?$/, "-pages.sqlite");

const overview = "overview";

const tables = `
  CREATE TABLE IF NOT EXISTS pages (key TEXT PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS lists (projectId TEXT PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL) STRICT;
  -- \`decidedAt\`: when a merge last used this answer.
  CREATE TABLE IF NOT EXISTS health (repository TEXT PRIMARY KEY, at INTEGER NOT NULL, decidedAt INTEGER, text TEXT NOT NULL) STRICT;
`;

function open(path: string) {
  const db = openDatabase(path);
  try {
    db.exec(tables);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Without a path, or with a file that is damaged, nothing outlives the server.
export function openPages(dbPath?: string) {
  let db: Database;
  try {
    db = open(dbPath ? fileFor(dbPath) : ":memory:");
  } catch {
    db = open(":memory:");
  }
  const everyHealth = db.kept(
    "SELECT repository, at, decidedAt, text FROM health",
    (rows) =>
      rows.map((row) => ({
        repository: String(row.repository),
        at: Number(row.at),
        decidedAt: row.decidedAt === null ? undefined : Number(row.decidedAt),
        text: String(row.text),
      })),
  );
  const everyList = db.kept("SELECT projectId, at, text FROM lists", (rows) =>
    rows.map((row) => ({
      projectId: String(row.projectId),
      at: Number(row.at),
      text: String(row.text),
    })),
  );
  return {
    get(key: string): { at: number; text: string } | undefined {
      const row = db.prepare("SELECT at, text FROM pages WHERE key=?").get(key);
      return row && { at: Number(row.at), text: String(row.text) };
    },
    save(key: string, text: string, at: number) {
      db.prepare(
        "INSERT INTO pages VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET at=excluded.at, text=excluded.text",
      ).run(key, at, text);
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
    saveList(projectId: string, text: string, at: number) {
      db.prepare(
        "INSERT INTO lists VALUES (?,?,?) ON CONFLICT(projectId) DO UPDATE SET at=excluded.at, text=excluded.text",
      ).run(projectId, at, text);
    },
    lists: () => everyList(),
    forgetLists(projectIds: string[]) {
      for (const id of projectIds)
        db.prepare("DELETE FROM lists WHERE projectId=?").run(id);
    },
    // It keeps when a merge used an answer before.
    saveHealth(repository: string, text: string, at: number) {
      db.prepare(
        "INSERT INTO health VALUES (?,?,NULL,?) ON CONFLICT(repository) DO UPDATE SET at=excluded.at, text=excluded.text",
      ).run(repository.toLowerCase(), at, text);
    },
    decidedHealth(repository: string, at: number) {
      db.prepare("UPDATE health SET decidedAt=? WHERE repository=?").run(
        at,
        repository.toLowerCase(),
      );
    },
    health: () => everyHealth(),
    forgetHealth(repositories: string[]) {
      for (const name of repositories)
        db.prepare("DELETE FROM health WHERE repository=?").run(name);
    },
    close: () => db.close(),
  };
}
