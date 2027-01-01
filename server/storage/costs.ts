import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { orchestratorId } from "../../shared/schema/tools.ts";
import {
  readState,
  type Found,
  type ReadState,
  type RecordMessage,
} from "../records.ts";

// An agent that a tool knows, and the one that started it there.
const knownAgent = z.object({
  agentId: z.string(),
  parentId: z.string().nullable(),
  // Some of its records could not be read.
  partial: z.number().transform((value) => !!value),
  // Null once the tool does not list it any more. What was read is then all there is.
  tool: orchestratorId.nullable(),
});

export type KnownAgent = z.infer<typeof knownAgent>;

const chatLink = z.object({
  agentId: z.string(),
  // Null since the owner unlinked it.
  projectId: z.string().nullable(),
  botId: z.string().nullable(),
  since: z.string(),
});

export type ChatLink = z.infer<typeof chatLink>;

export type SavedMessage = RecordMessage & { agentId: string };

export type ReadPart = Found & {
  file: string;
  agentId: string;
  state: ReadState;
};

const counts = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "cacheWriteLong",
] as const;

// What the agents used. It stays when an agent, its conversation or its project is gone.
// An amount is never here, because `shared/prices.ts` can learn a price later.
export function openCosts(path: At) {
  const db = openDatabase(path);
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
      agentId TEXT PRIMARY KEY, parentId TEXT, partial INTEGER NOT NULL,
      tool TEXT
    ) STRICT;
    -- The project and the teammate of each conversation that the owner linked, since
    -- Ducky saw them. A change adds a row.
    CREATE TABLE IF NOT EXISTS costChats (
      agentId TEXT NOT NULL, projectId TEXT, botId TEXT,
      since TEXT NOT NULL, PRIMARY KEY (agentId, since)
    ) STRICT;
    -- The tasks of each pull request while it was open, because the code service lists it
    -- no more once it is merged.
    CREATE TABLE IF NOT EXISTS costPulls (
      url TEXT NOT NULL, taskId TEXT NOT NULL, PRIMARY KEY (url, taskId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS mergedTasks (
      taskId TEXT PRIMARY KEY, at TEXT NOT NULL
    ) STRICT;
    -- These two are not columns above, because an older Ducky inserts without the names of
    -- the columns. It has to work again after a rollback.
    CREATE TABLE IF NOT EXISTS costCompactions (
      id TEXT PRIMARY KEY, agentId TEXT NOT NULL, at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS costCompactionsOf ON costCompactions(agentId, at);
    -- The agents whose compactions are all known.
    CREATE TABLE IF NOT EXISTS costContexts (agentId TEXT PRIMARY KEY) STRICT;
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
    RETURNING agentId
  `);
  const saveCompaction = db.prepare(`
    INSERT INTO costCompactions VALUES (?,?,?) ON CONFLICT DO NOTHING
    RETURNING agentId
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
  const lastUsed = db.kept(
    `SELECT m.model FROM json_each(?) AS a CROSS JOIN costMessages AS m
           ON m.rowid = (SELECT rowid FROM costMessages
             WHERE agentId=a.value AND inside IS NULL AND model<>'unknown'
             ORDER BY at DESC LIMIT 1)
           ORDER BY a.key LIMIT 1`,
    (rows) => rows.map((row) => z.string().parse(row.model)),
  );
  const tasksOf = db.kept(
    "SELECT taskId FROM costPulls WHERE url=? ORDER BY taskId",
    (rows) => rows.map((row) => z.string().parse(row.taskId)),
  );
  return {
    file(file: string): ReadState | undefined {
      const row = readFile.get(file);
      return row && readState.parse(JSON.parse(z.string().parse(row.state)));
    },
    // What was found and where the read of its files ended, together. Gives the agents
    // that used more than before, or that have a new compaction.
    save(parts: ReadPart[]) {
      const changed = new Set<string>();
      transaction(() => {
        for (const { compactions, file, agentId, messages, state } of parts) {
          for (const m of messages) {
            const row = saveMessage.get(
              ...[m.id, agentId, m.inside ?? null, m.model, m.at],
              ...counts.map((c) => m[c]),
              Number(!!m.fast),
            );
            if (row) changed.add(row.agentId as string);
          }
          for (const { id, at } of compactions)
            if (saveCompaction.get(id, agentId, at)) changed.add(agentId);
          saveFile.run(file, JSON.stringify(state));
        }
      });
      return changed;
    },
    agents: (): KnownAgent[] =>
      z.array(knownAgent).parse(db.prepare("SELECT * FROM costAgents").all()),
    saveAgent({ agentId, parentId, partial, tool }: KnownAgent) {
      db.prepare(
        `INSERT INTO costAgents VALUES ($agentId,$parentId,$partial,$tool)
        ON CONFLICT(agentId) DO UPDATE SET
          parentId=excluded.parentId, partial=excluded.partial, tool=excluded.tool
        WHERE parentId IS NOT excluded.parentId OR partial<>excluded.partial
          OR tool IS NOT excluded.tool`,
      ).run({ agentId, parentId, partial: Number(partial), tool });
    },
    // In the order of their times. Only this file writes them, so they are not checked.
    messages: (agentId: string): SavedMessage[] =>
      messagesOf.all(agentId).map((row) => ({
        ...(row as unknown as SavedMessage),
        inside: (row.inside as string | null) ?? undefined,
        fast: !!row.fast || undefined,
      })),
    // The model that the first of these agents with a known one used last, without those of
    // its helpers and those without a name. One query, because the page asks again and again.
    lastModel: (agentIds: string[]): string | undefined =>
      lastUsed(JSON.stringify(agentIds))[0],
    // When its conversations were compacted. Undefined when that is not known.
    compactions(agentId: string): string[] | undefined {
      const isKnown = db
        .prepare("SELECT 1 FROM costContexts WHERE agentId=?")
        .get(agentId);
      if (!isKnown) return;
      return db
        .prepare("SELECT at FROM costCompactions WHERE agentId=? ORDER BY at")
        .all(agentId)
        .map((row) => z.string().parse(row.at));
    },
    // The agents whose compactions are all known.
    contexts: () =>
      new Set(
        db
          .prepare("SELECT agentId FROM costContexts")
          .all()
          .map((row) => row.agentId as string),
      ),
    setContext(agentId: string, isKnown: boolean) {
      db.prepare(
        isKnown
          ? "INSERT INTO costContexts VALUES (?) ON CONFLICT DO NOTHING"
          : "DELETE FROM costContexts WHERE agentId=?",
      ).run(agentId);
    },
    // The oldest first.
    chats: (): ChatLink[] =>
      z
        .array(chatLink)
        .parse(db.prepare("SELECT * FROM costChats ORDER BY since").all()),
    linkChat({ agentId, projectId, botId, since }: ChatLink) {
      db.prepare("INSERT OR REPLACE INTO costChats VALUES (?,?,?,?)").run(
        ...[agentId, projectId, botId, since],
      );
    },
    tasksOfPull: (url: string): string[] => tasksOf(url.toLowerCase()),
    // The tasks of every pull request, with its address in small letters.
    links: () =>
      z
        .array(z.object({ url: z.string(), taskId: z.string() }))
        .parse(db.prepare("SELECT url, taskId FROM costPulls").all()),
    // An empty list changes nothing: the link can come from an agent that is gone.
    linkPull(url: string, taskIds: string[]) {
      const ids = [...new Set(taskIds)].sort();
      if (!ids.length || `${ids}` === `${this.tasksOfPull(url)}`) return;
      transaction(() => {
        db.prepare("DELETE FROM costPulls WHERE url=?").run(url.toLowerCase());
        for (const id of ids)
          db.prepare("INSERT INTO costPulls VALUES (?,?)").run(
            ...[url.toLowerCase(), id],
          );
      });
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
