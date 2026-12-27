import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { readState, type ReadState, type RecordMessage } from "../records.ts";

// An agent that a tool knows, and the one that started it there.
const knownAgent = z.object({
  agentId: z.string(),
  parentId: z.string().nullable(),
  // Some of its records could not be read.
  partial: z.number().transform((value) => !!value),
});

export type KnownAgent = z.infer<typeof knownAgent>;

const chatLink = z.object({
  agentId: z.string(),
  projectId: z.string(),
  botId: z.string().nullable(),
  since: z.string(),
});

export type ChatLink = z.infer<typeof chatLink>;

export type SavedMessage = RecordMessage & { agentId: string };

export interface ReadPart {
  file: string;
  agentId: string;
  messages: RecordMessage[];
  state: ReadState;
}

const counts = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "cacheWriteLong",
] as const;

// What the agents used. It stays when an agent, its conversation or its project is gone.
// An amount is never here, because `shared/prices.ts` can learn a price later.
export function openCosts(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS costMessages (
      id TEXT PRIMARY KEY, agentId TEXT NOT NULL,
      -- The agent that wrote it, when the one of the tool started it itself.
      inside TEXT,
      model TEXT NOT NULL, at TEXT NOT NULL,
      input INTEGER NOT NULL, output INTEGER NOT NULL, cacheRead INTEGER NOT NULL,
      cacheWrite INTEGER NOT NULL, cacheWriteLong INTEGER NOT NULL,
      fast INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS costMessagesOf ON costMessages(agentId, at);
    -- Where the last read of each file ended. Its name has only IDs.
    CREATE TABLE IF NOT EXISTS costFiles (
      file TEXT PRIMARY KEY, state TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS costAgents (
      agentId TEXT PRIMARY KEY, parentId TEXT, partial INTEGER NOT NULL
    ) STRICT;
    -- The conversations that the owner linked, since Ducky saw them.
    CREATE TABLE IF NOT EXISTS costChats (
      agentId TEXT NOT NULL, projectId TEXT NOT NULL, botId TEXT,
      since TEXT NOT NULL, PRIMARY KEY (agentId, projectId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS mergedTasks (
      taskId TEXT PRIMARY KEY, at TEXT NOT NULL
    ) STRICT;
  `);
  const readFile = db.prepare("SELECT state FROM costFiles WHERE file=?");
  const saveFile = db.prepare("INSERT OR REPLACE INTO costFiles VALUES (?,?)");
  // The same message can be written again with more tokens, or read again. It stays with
  // the agent that had it first, because a conversation can go on in a copy.
  const saveMessage = db.prepare(`
    INSERT INTO costMessages VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET
      ${counts.map((c) => `${c}=max(${c}, excluded.${c})`).join(", ")}
    WHERE ${counts.map((c) => `excluded.${c} > ${c}`).join(" OR ")}
  `);
  const messagesOf = db.prepare(
    "SELECT * FROM costMessages WHERE agentId=? ORDER BY at",
  );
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
  return {
    file(file: string): ReadState | undefined {
      const row = readFile.get(file);
      return row && readState.parse(JSON.parse(z.string().parse(row.state)));
    },
    // The messages and where the read of their files ended, together.
    save(parts: ReadPart[]) {
      transaction(() => {
        for (const { file, agentId, messages, state } of parts) {
          for (const m of messages)
            saveMessage.run(
              ...[m.id, agentId, m.inside ?? null, m.model, m.at],
              ...counts.map((c) => m[c]),
              Number(!!m.fast),
            );
          saveFile.run(file, JSON.stringify(state));
        }
      });
    },
    agents: (): KnownAgent[] =>
      z.array(knownAgent).parse(db.prepare("SELECT * FROM costAgents").all()),
    saveAgent({ agentId, parentId, partial }: KnownAgent) {
      db.prepare(
        `INSERT INTO costAgents VALUES ($agentId,$parentId,$partial)
        ON CONFLICT(agentId) DO UPDATE SET
          parentId=excluded.parentId, partial=excluded.partial
        WHERE parentId IS NOT excluded.parentId OR partial<>excluded.partial`,
      ).run({ agentId, parentId, partial: Number(partial) });
    },
    // In the order of their times. Only this file writes them, so they are not checked.
    messages: (agentId: string): SavedMessage[] =>
      messagesOf.all(agentId).map((row) => ({
        ...(row as unknown as SavedMessage),
        inside: (row.inside as string | null) ?? undefined,
        fast: !!row.fast || undefined,
      })),
    chats: (): ChatLink[] =>
      z.array(chatLink).parse(db.prepare("SELECT * FROM costChats").all()),
    linkChat({ agentId, projectId, botId, since }: ChatLink) {
      db.prepare("INSERT OR IGNORE INTO costChats VALUES (?,?,?,?)").run(
        ...[agentId, projectId, botId, since],
      );
    },
    // When the pull request of each task was merged.
    merged: () =>
      new Map(
        db
          .prepare("SELECT taskId, at FROM mergedTasks")
          .all()
          .map((row) => [
            z.string().parse(row.taskId),
            z.string().parse(row.at),
          ]),
      ),
    // The last merge counts, in whatever order Ducky learns of them.
    setMerged(taskId: string, at: string) {
      db.prepare(
        `INSERT INTO mergedTasks VALUES (?,?)
        ON CONFLICT(taskId) DO UPDATE SET at=excluded.at WHERE excluded.at > at`,
      ).run(taskId, at);
    },
    close: () => db.close(),
  };
}

export type Costs = ReturnType<typeof openCosts>;
