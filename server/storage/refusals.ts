import { refusal, type Refused } from "../../shared/schema/refusals.ts";
import { openDatabase, type At } from "./database.ts";
import { createRows } from "./parsed.ts";
import { transaction } from "./transaction.ts";

const days = 30;
const mostActions = 20;
const mostShown = 100;

const oldest = (now: number) =>
  new Date(now - days * 24 * 3_600_000).toISOString();

const row = refusal
  .extend({
    taskId: refusal.shape.taskId.nullable(),
    botId: refusal.shape.botId.nullable(),
  })
  .transform(({ botId, taskId, ...rest }): Refused => ({
    ...rest,
    ...(taskId && { taskId }),
    ...(botId && { botId }),
  }));

// The commands of the owner that Ducky refused to its bots. In a table of its own, because an
// older release ignores it. The bot is the one of the launch, so `openProjects` comes first.
export function openRefusals(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS refusals (
      agentId TEXT NOT NULL, action TEXT NOT NULL, projectId TEXT NOT NULL,
      launch TEXT NOT NULL, taskId TEXT, at TEXT NOT NULL, lastAt TEXT NOT NULL,
      count INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (agentId, action)
    ) STRICT;
  `);
  const all = db.kept(
    `SELECT refusals.agentId || ' ' || action AS id, refusals.*, record ->> '$.botId' AS botId
      FROM refusals LEFT JOIN assignments ON requestId = launch ORDER BY lastAt DESC`,
    createRows(row),
  );
  // Also before the next one is saved.
  const recent = (now: number) => all().filter((r) => r.lastAt >= oldest(now));
  return {
    // A loop of a bot adds no row, and what it gives as an action adds only some.
    save(
      {
        action,
        agentId,
        launch,
        projectId,
        taskId,
      }: Pick<
        Refused,
        "action" | "agentId" | "launch" | "projectId" | "taskId"
      >,
      now = Date.now(),
    ) {
      const at = new Date(now).toISOString();
      transaction(db, () => {
        db.prepare("DELETE FROM refusals WHERE lastAt<?").run(oldest(now));
        const known = db
          .prepare("SELECT action FROM refusals WHERE agentId=?")
          .all(agentId)
          .map((r) => r.action);
        const isNew = !known.includes(action);
        db.prepare(
          `INSERT INTO refusals (agentId, action, projectId, launch, taskId, at, lastAt, count)
            VALUES (?,?,?,?,?,?,?,1)
            ON CONFLICT DO UPDATE SET count=count+1, lastAt=excluded.lastAt`,
        ).run(
          agentId,
          isNew && known.length >= mostActions ? "other" : action,
          ...[projectId, launch, taskId ?? null, at, at],
        );
      });
    },
    // The newest first.
    list: (projectId: string, now = Date.now()) =>
      recent(now)
        .filter((r) => r.projectId === projectId)
        .slice(0, mostShown),
    unseen: (now = Date.now()) => recent(now).filter((r) => r.count > r.seen),
    see(agentId: string) {
      db.prepare("UPDATE refusals SET seen=count WHERE agentId=?").run(agentId);
    },
    close: () => db.close(),
  };
}
