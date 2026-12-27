import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { chat } from "../../shared/schema/chats.ts";

const savedChat = chat.omit({ state: true }).extend({
  // Null for one that Ducky started. The launch with the same ID has both.
  botId: z.uuid().nullable(),
  agentId: z.string().nullable(),
});

export type SavedChat = z.infer<typeof savedChat>;

// The conversations of each project. The tool owns everything else about them.
export function openChats(path: string) {
  const db = new DatabaseSync(path);
  // An older version reads and writes only `chats`, by position. So it keeps its columns
  // and one conversation of each project, and the others are in `moreChats`.
  db.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      projectId TEXT PRIMARY KEY, id TEXT NOT NULL, orchestrator TEXT NOT NULL,
      agentId TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS moreChats (
      projectId TEXT NOT NULL, id TEXT PRIMARY KEY, orchestrator TEXT NOT NULL,
      agentId TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS chatBots (
      id TEXT PRIMARY KEY, botId TEXT NOT NULL
    ) STRICT;
  `);
  function transaction(write: () => void) {
    db.exec("BEGIN IMMEDIATE");
    try {
      write();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const drop = (id: string) => {
    for (const table of ["chats", "moreChats", "chatBots"])
      db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
  };
  // The oldest of the others takes a place that is empty, so an older version opens one.
  const fill = () =>
    db.exec(`
      INSERT INTO chats SELECT projectId, id, orchestrator, agentId FROM moreChats
        WHERE rowid IN (SELECT min(rowid) FROM moreChats GROUP BY projectId)
          AND projectId NOT IN (SELECT projectId FROM chats);
      DELETE FROM moreChats WHERE id IN (SELECT id FROM chats);
    `);
  // An older version can have removed the one in `chats`.
  transaction(fill);
  return {
    // Those that an older version knows come first.
    list: (): SavedChat[] =>
      ["chats", "moreChats"].flatMap((table) =>
        db
          .prepare(
            `SELECT ${table}.*, botId FROM ${table} LEFT JOIN chatBots USING (id)
            ORDER BY ${table}.rowid`,
          )
          .all()
          .map((row) => savedChat.parse(row)),
      ),
    save(
      { projectId, id, botId, orchestrator, agentId }: SavedChat,
      replaces?: string,
    ) {
      transaction(() => {
        if (replaces) drop(replaces);
        const taken = db
          .prepare("SELECT 1 FROM chats WHERE projectId=?")
          .get(projectId);
        db.prepare(
          `INSERT INTO ${taken ? "moreChats" : "chats"} VALUES (?,?,?,?)`,
        ).run(projectId, id, orchestrator, agentId);
        if (botId)
          db.prepare("INSERT INTO chatBots VALUES (?,?)").run(id, botId);
      });
    },
    remove(id: string) {
      transaction(() => {
        drop(id);
        fill();
      });
    },
    close: () => db.close(),
  };
}
