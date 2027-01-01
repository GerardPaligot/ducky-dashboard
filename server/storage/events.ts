import { openDatabase, type At } from "./database.ts";
import {
  event,
  type DuckyEvent,
  type EventRequest,
} from "../../shared/schema/events.ts";
import { transaction } from "./transaction.ts";

const days = 30;
const mostEachHour = 20;
const mostOfProject = 1000;
const mostShown = 100;

const before = (now: number, ms: number) => new Date(now - ms).toISOString();
const oldest = (now: number) => before(now, days * 24 * 3_600_000);

const read = (row: Record<string, unknown>): DuckyEvent =>
  event.parse({ ...row, from: "script", lastAt: row.lastAt ?? undefined });

// What the scripts of the owner said about a project. Alone, an event starts nothing. In a table of
// its own, because an older release ignores it.
export function openEvents(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, type TEXT NOT NULL,
      at TEXT NOT NULL, text TEXT NOT NULL, more INTEGER NOT NULL DEFAULT 0, lastAt TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS eventsOf ON events (projectId, id);
  `);
  return {
    // Gives how many were only counted, when this one is over the limit of its hour.
    save(
      { project, text, type }: EventRequest,
      now = Date.now(),
    ): number | undefined {
      let counted: number | undefined;
      const at = new Date(now).toISOString();
      transaction(db, () => {
        db.prepare("DELETE FROM events WHERE at<?").run(oldest(now));
        const { recent } = db
          .prepare(
            "SELECT count(*) AS recent FROM events WHERE projectId=? AND type=? AND at>?",
          )
          .get(project, type, before(now, 3_600_000)) as { recent: number };
        if (recent < mostEachHour) {
          db.prepare(
            "INSERT INTO events (projectId, type, at, text) VALUES (?,?,?,?)",
          ).run(project, type, at, text);
          db.prepare(
            "DELETE FROM events WHERE projectId=? AND id NOT IN (SELECT id FROM events WHERE projectId=? ORDER BY id DESC LIMIT ?)",
          ).run(project, project, mostOfProject);
          return;
        }
        const { more } = db
          .prepare(
            "UPDATE events SET more=more+1, lastAt=? WHERE id=(SELECT max(id) FROM events WHERE projectId=? AND type=?) RETURNING more",
          )
          .get(at, project, type) as { more: number };
        counted = more;
      });
      return counted;
    },
    // The newest first.
    list: (projectId: string, now = Date.now()) =>
      db
        .prepare(
          "SELECT id, type, at, text, more, lastAt FROM events WHERE projectId=? AND at>=? ORDER BY id DESC LIMIT ?",
        )
        .all(projectId, oldest(now), mostShown)
        .map(read),
    // Those that came after this one, in their order.
    after: (projectId: string, id: number, now = Date.now()) =>
      db
        .prepare(
          "SELECT id, type, at, text, more, lastAt FROM events WHERE projectId=? AND id>? AND at>=? ORDER BY id",
        )
        .all(projectId, id, oldest(now))
        .map(read),
    close: () => db.close(),
  };
}
