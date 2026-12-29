import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  compass,
  compassCase,
  compassPaths,
  compassTest,
  refusedLine,
  type Compass,
  type CompassCase,
  type CompassKind,
  type CompassTest,
  type RefusedLine,
} from "../../shared/schema/compass.ts";
import { transaction } from "./transaction.ts";

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

const pathsRow = z.object({ principles: z.string(), goals: z.string() });

// The proposals for the principles and the goals of a project, and their tests. An older
// release ignores these tables.
export function openCompass(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS compassProposals (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS compassRefused (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS compassPaths (
      projectId TEXT PRIMARY KEY, principles TEXT NOT NULL, goals TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS compassCases (
      choiceId TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS compassTests (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
  `);
  // The rows of one table, the latest first.
  function table<T extends { id: string; projectId: string }>(
    name: "compassProposals" | "compassTests",
    schema: z.ZodType<T>,
  ) {
    const parse = (row: Record<string, unknown>) => schema.parse(recordOf(row));
    const get = (id: string): T | undefined => {
      const row = db.prepare(`SELECT record FROM ${name} WHERE id=?`).get(id);
      return row && parse(row);
    };
    return {
      get,
      of: (projectId: string): T[] =>
        db
          .prepare(
            `SELECT record FROM ${name} WHERE projectId=? ORDER BY rowid DESC`,
          )
          .all(projectId)
          .map(parse),
      // The latest one of each project.
      list: (): T[] =>
        db
          .prepare(
            `SELECT record FROM ${name} WHERE rowid IN (SELECT max(rowid) FROM ${name} GROUP BY projectId) ORDER BY rowid`,
          )
          .all()
          .map(parse),
      add: (value: T) =>
        void db
          .prepare(`INSERT INTO ${name} VALUES (?,?,?)`)
          .run(value.id, value.projectId, JSON.stringify(value)),
      // For one that started nothing.
      remove: (id: string) =>
        void db.prepare(`DELETE FROM ${name} WHERE id=?`).run(id),
      save: (value: T) =>
        void db
          .prepare(`UPDATE ${name} SET record=? WHERE id=?`)
          .run(JSON.stringify(value), value.id),
    };
  }
  const proposals = table<Compass>("compassProposals", compass);
  const tests = table<CompassTest>("compassTests", compassTest);
  return {
    proposals: {
      ...proposals,
      // Changes nothing when it is not in one of these states any more. Nothing waits
      // between the read and the write.
      change(
        id: string,
        from: Compass["state"]["kind"][],
        value: Partial<Omit<Compass, "id">>,
        {
          refused = [],
          forget = [],
        }: { refused?: RefusedLine[]; forget?: string[] } = {},
      ): boolean {
        const known = proposals.get(id);
        if (!known || !from.includes(known.state.kind)) return false;
        transaction(db, () => {
          proposals.save({ ...known, ...value });
          for (const line of forget)
            db.prepare("DELETE FROM compassRefused WHERE id=?").run(line);
          for (const line of refused)
            db.prepare(
              "INSERT OR REPLACE INTO compassRefused VALUES (?,?,?)",
            ).run(line.id, line.projectId, JSON.stringify(line));
        });
        return true;
      },
      refusedOf: (projectId: string): RefusedLine[] =>
        db
          .prepare(
            "SELECT record FROM compassRefused WHERE projectId=? ORDER BY rowid",
          )
          .all(projectId)
          .map((row) => refusedLine.parse(recordOf(row))),
    },
    tests: {
      ...tests,
      // The same for a test.
      change(
        id: string,
        from: CompassTest["state"]["kind"][],
        value: Partial<Omit<CompassTest, "id">>,
      ): boolean {
        const known = tests.get(id);
        if (!known || !from.includes(known.state.kind)) return false;
        tests.save({ ...known, ...value });
        return true;
      },
    },
    // The defaults apply until the owner chose others.
    pathsOf(projectId: string): Record<CompassKind, string> {
      const row = db
        .prepare("SELECT principles, goals FROM compassPaths WHERE projectId=?")
        .get(projectId);
      return row ? pathsRow.parse(row) : compassPaths;
    },
    setPaths: (projectId: string, value: Record<CompassKind, string>) =>
      void db
        .prepare("INSERT OR REPLACE INTO compassPaths VALUES (?,?,?)")
        .run(projectId, value.principles, value.goals),
    // The situations of the decisions that were kept aside, by the ID of the decision.
    casesOf: (projectId: string) =>
      new Map(
        db
          .prepare(
            "SELECT choiceId, record FROM compassCases WHERE projectId=? ORDER BY rowid",
          )
          .all(projectId)
          .map((row): [string, CompassCase] => [
            z.string().parse(row.choiceId),
            compassCase.parse(recordOf(row)),
          ]),
      ),
    addCase: (choiceId: string, projectId: string, value: CompassCase) =>
      void db
        .prepare("INSERT OR REPLACE INTO compassCases VALUES (?,?,?)")
        .run(choiceId, projectId, JSON.stringify(value)),
    close: () => db.close(),
  };
}

export type CompassStore = ReturnType<typeof openCompass>;
