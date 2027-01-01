import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { findingKind } from "../../shared/schema/finding-kinds.ts";
import { type CausedItem } from "../../shared/schema/merge-days.ts";
import { part } from "../../shared/schema/parts.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  changeType,
  fate,
  importance,
  workCause,
  type ResultCause,
  type WorkCause,
} from "../../shared/schema/results.ts";
import { transaction } from "./transaction.ts";

const at = z.iso.datetime();

const pull = z.object({
  state: z.enum(["open", "merged", "closed"]),
  mergedAt: at.optional(),
  type: changeType.optional(),
  lines: z.number().optional(),
  files: z.number().optional(),
  // The commit of its base branch.
  base: z.string().optional(),
  // What the last read was about, so that nothing is asked twice.
  stamp: z.string(),
});

export type SavedPull = z.infer<typeof pull>;

const finding = z.object({
  id: z.string(),
  at,
  // In the text of this review, so it has no thread.
  review: z.number().optional(),
  // The launch that its mark names.
  launch: z.string().optional(),
  // The number, the kind and the part in its mark.
  number: z.number().optional(),
  kind: findingKind.optional(),
  part: part.optional(),
  fate,
  commit: z.string().optional(),
  lines: z.number().optional(),
});

export type SavedFinding = z.infer<typeof finding>;

const judgment = z.object({
  id: z.string(),
  by: z.enum(["check", "you"]),
  importance: importance.nullable(),
  problem: z.string().nullable(),
  at,
});

export type Judgment = z.infer<typeof judgment>;

const end = z.object({
  requestId: z.string(),
  at,
  outcome: z.enum(["finished", "failed", "stopped", "unsure"]),
  // The code service was read since, so what is not there was not written.
  known: z.number().transform((value) => !!value),
});

export type SavedEnd = z.infer<typeof end>;

const question = z.object({
  requestId: z.string(),
  since: at,
  // Null while it waits for the owner.
  until: at.nullable(),
});

export type Question = z.infer<typeof question>;

const cause = z.object({
  projectId: z.string(),
  item: z.string(),
  cause: z.number(),
  at,
});

const itemKey = (item: CausedItem) =>
  "taskId" in item ? "task " + item.taskId : "pull " + item.pull;

const itemOf = (key: string): CausedItem => {
  const value = key.slice("task ".length);
  return key.startsWith("task ") ? { taskId: value } : { pull: Number(value) };
};

// What each bot brought, as far as no other table has it. Only numbers, categories, times
// and IDs, never a text. It stays when a bot, an agent or a project is gone. Each row has a
// natural key, so that nothing counts twice.
export function openResults(path: At) {
  const db = openDatabase(path);
  db.exec(`
    -- Since when Ducky records.
    CREATE TABLE IF NOT EXISTS resultSince (
      id INTEGER PRIMARY KEY CHECK (id = 1), at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS resultPulls (
      url TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    -- The commits that failed in CI.
    CREATE TABLE IF NOT EXISTS resultFailures (
      url TEXT NOT NULL, head TEXT NOT NULL, PRIMARY KEY (url, head)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS resultFindings (
      url TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY (url, id)
    ) STRICT;
    -- What a finding is worth, and which others are about the same problem. The choice of
    -- the owner has its own row, so no final check replaces it.
    CREATE TABLE IF NOT EXISTS resultJudgments (
      url TEXT NOT NULL, id TEXT NOT NULL, by TEXT NOT NULL,
      importance TEXT, problem TEXT, at TEXT NOT NULL, PRIMARY KEY (url, id, by)
    ) STRICT;
    -- How each launch ended. Its agent can do other work since.
    CREATE TABLE IF NOT EXISTS resultEnds (
      requestId TEXT PRIMARY KEY, at TEXT NOT NULL, outcome TEXT NOT NULL,
      known INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS resultQuestions (
      requestId TEXT NOT NULL, since TEXT NOT NULL, until TEXT,
      PRIMARY KEY (requestId, since)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS resultCauses (
      sourceId TEXT NOT NULL, projectId TEXT NOT NULL, item TEXT NOT NULL,
      cause INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (sourceId, item)
    ) STRICT;
    -- The same for a project without a code service. Both are the task of a work.
    CREATE TABLE IF NOT EXISTS resultWorkCauses (
      sourceId TEXT NOT NULL, projectId TEXT NOT NULL, item TEXT NOT NULL,
      cause TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (sourceId, item)
    ) STRICT;
  `);
  db.prepare("INSERT OR IGNORE INTO resultSince VALUES (1,?)").run(
    new Date().toISOString(),
  );
  const { at: since } = z
    .object({ at })
    .parse(db.prepare("SELECT at FROM resultSince").get());
  const listOf = <T>(
    table: "resultEnds" | "resultQuestions",
    id: string,
    schema: z.ZodType<T>,
    order = "",
  ) => {
    const toRecords = createRows(schema);
    const every = db.kept(
      `SELECT *, ${id} AS id FROM ${table} ${order}`,
      toRecords,
    );
    const some = db.kept(
      `SELECT *, ${id} AS id FROM ${table}
              WHERE requestId IN (SELECT value FROM json_each(?)) ${order}`,
      toRecords,
    );
    return (ids?: string[]) => (ids ? some(JSON.stringify(ids)) : every());
  };
  const ended = listOf("resultEnds", "requestId", end);
  const asked = listOf(
    "resultQuestions",
    "json_array(requestId, since)",
    question,
    "ORDER BY since",
  );
  const saveJudgment = db.prepare(
    "INSERT OR REPLACE INTO resultJudgments VALUES ($url,$id,$by,$importance,$problem,$at)",
  );
  const parsed = <T extends z.ZodType>(
    shape: T,
    rows: Record<string, unknown>[],
  ): z.infer<T>[] =>
    rows.map((row) =>
      shape.parse(JSON.parse(z.string().parse(row.record)) as unknown),
    );
  return {
    since,
    pull: (url: string): SavedPull | undefined =>
      parsed(
        pull,
        db.prepare("SELECT record FROM resultPulls WHERE url=?").all(url),
      ).at(0),
    // What one answer of the code service says, all of it or nothing. A thread that is
    // gone goes. A finding in a text stays, because the code service gives only the last
    // reviews.
    savePull(url: string, value: SavedPull, findings: SavedFinding[]) {
      transaction(db, () => {
        db.prepare("INSERT OR REPLACE INTO resultPulls VALUES (?,?)").run(
          ...[url, JSON.stringify(value)],
        );
        db.prepare(
          "DELETE FROM resultFindings WHERE url=? AND record ->> '$.review' IS NULL",
        ).run(url);
        for (const finding of findings)
          db.prepare(
            "INSERT OR REPLACE INTO resultFindings VALUES (?,?,?)",
          ).run(url, finding.id, JSON.stringify(finding));
      });
    },
    findings: (url: string): SavedFinding[] =>
      parsed(
        finding,
        db
          .prepare("SELECT record FROM resultFindings WHERE url=? ORDER BY id")
          .all(url),
      ),
    fail: (url: string, head: string) =>
      void db
        .prepare("INSERT OR IGNORE INTO resultFailures VALUES (?,?)")
        .run(url, head),
    failures: (url: string) =>
      Number(
        db
          .prepare("SELECT count(*) AS n FROM resultFailures WHERE url=?")
          .get(url)!.n,
      ),
    judgments: (url: string): Judgment[] =>
      z
        .array(judgment)
        .parse(
          db
            .prepare(
              "SELECT id,by,importance,problem,at FROM resultJudgments WHERE url=? ORDER BY id",
            )
            .all(url),
        ),
    // A later final check only changes what it judges again.
    judge(url: string, rows: Omit<Judgment, "by" | "at">[], at: string) {
      transaction(db, () => {
        for (const row of rows)
          saveJudgment.run({ url, by: "check", at, ...row });
      });
    },
    choose(url: string, rows: Omit<Judgment, "by" | "at">[], at: string) {
      transaction(db, () => {
        for (const row of rows)
          saveJudgment.run({ url, by: "you", at, ...row });
      });
    },
    // With `ids`, only of these launches.
    ends: (ids?: string[]): Map<string, SavedEnd> =>
      new Map(ended(ids).map((row) => [row.requestId, row])),
    // Once it finished, what the agent does is other work. Before, it can still go on.
    saveEnd: (requestId: string, at: string, outcome: SavedEnd["outcome"]) =>
      void db
        .prepare(
          `INSERT INTO resultEnds VALUES (?,?,?,0) ON CONFLICT(requestId) DO UPDATE
          SET at=excluded.at, outcome=excluded.outcome, known=0
          WHERE outcome <> 'finished'`,
        )
        .run(requestId, at, outcome),
    settle: (requestId: string) =>
      void db
        .prepare("UPDATE resultEnds SET known=1 WHERE requestId=? AND known=0")
        .run(requestId),
    questions: (ids?: string[]): Question[] => asked(ids),
    ask: (requestId: string, since: string) =>
      void db
        .prepare("INSERT OR IGNORE INTO resultQuestions VALUES (?,?,NULL)")
        .run(requestId, since),
    answered: (requestId: string, until: string) =>
      void db
        .prepare(
          "UPDATE resultQuestions SET until=max(since, ?) WHERE requestId=? AND until IS NULL",
        )
        .run(until, requestId),
    causes: (sourceId: string): ResultCause[] =>
      z
        .array(cause)
        .parse(
          db
            .prepare(
              "SELECT projectId,item,cause,at FROM resultCauses WHERE sourceId=? ORDER BY at,item",
            )
            .all(sourceId),
        )
        .map(({ item, ...row }) => ({ item: itemOf(item), ...row })),
    // The same answer again keeps its time.
    setCause: (
      { id, sourceId }: Pick<DuckyProject, "id" | "sourceId">,
      item: CausedItem,
      cause: number,
      at: string,
    ) =>
      void db
        .prepare(
          `INSERT INTO resultCauses VALUES (?,?,?,?,?)
          ON CONFLICT(sourceId, item) DO UPDATE SET cause=excluded.cause, at=excluded.at
          WHERE cause <> excluded.cause`,
        )
        .run(sourceId, id, itemKey(item), cause, at),
    removeCause: (sourceId: string, item: CausedItem) =>
      void db
        .prepare("DELETE FROM resultCauses WHERE sourceId=? AND item=?")
        .run(sourceId, itemKey(item)),
    workCauses: (sourceId: string): WorkCause[] =>
      db
        .prepare(
          "SELECT projectId,item,cause,at FROM resultWorkCauses WHERE sourceId=? ORDER BY at,item",
        )
        .all(sourceId)
        .map(({ item, ...row }) =>
          workCause.parse({ ...row, item: { taskId: item } }),
        ),
    // The same answer again keeps its time.
    setWorkCause: (
      { id, sourceId }: Pick<DuckyProject, "id" | "sourceId">,
      item: WorkCause["item"],
      cause: string,
      at: string,
    ) =>
      void db
        .prepare(
          `INSERT INTO resultWorkCauses VALUES (?,?,?,?,?)
          ON CONFLICT(sourceId, item) DO UPDATE SET cause=excluded.cause, at=excluded.at
          WHERE cause <> excluded.cause`,
        )
        .run(sourceId, id, item.taskId, cause, at),
    removeWorkCause: (sourceId: string, item: WorkCause["item"]) =>
      void db
        .prepare("DELETE FROM resultWorkCauses WHERE sourceId=? AND item=?")
        .run(sourceId, item.taskId),
    close: () => db.close(),
  };
}
