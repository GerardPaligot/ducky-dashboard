import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { chat } from "../../shared/schema/chats.ts";

const savedChat = chat.omit({ state: true }).extend({
  // Null for one that Ducky started. The launch with the same ID has its agent.
  agentId: z.string().nullable(),
});

export type SavedChat = z.infer<typeof savedChat>;

// The current conversation of each project. The tool owns everything else about it.
export function openChats(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      projectId TEXT PRIMARY KEY, id TEXT NOT NULL, orchestrator TEXT NOT NULL,
      agentId TEXT
    ) STRICT;
  `);
  const list = (): SavedChat[] =>
    db
      .prepare("SELECT * FROM chats")
      .all()
      .map((row) => savedChat.parse(row));
  return {
    list,
    get: (projectId: string) => list().find((c) => c.projectId === projectId),
    save({ projectId, id, orchestrator, agentId }: SavedChat) {
      db.prepare("INSERT OR REPLACE INTO chats VALUES (?,?,?,?)").run(
        ...[projectId, id, orchestrator, agentId],
      );
    },
    remove(projectId: string) {
      db.prepare("DELETE FROM chats WHERE projectId=?").run(projectId);
    },
    close: () => db.close(),
  };
}
