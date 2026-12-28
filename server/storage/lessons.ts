import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  lesson,
  refusedRule,
  type Lesson,
  type LessonState,
  type RefusedRule,
} from "../../shared/schema/lessons.ts";
import { transaction } from "./transaction.ts";

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

// What was learned from the reviews, and which agent each key belongs to. An older release
// ignores these tables, and then learns nothing.
export function openLessons(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS refusedRules (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lessonKeys (
      id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS weeklyLessons (
      projectId TEXT PRIMARY KEY
    ) STRICT;
  `);
  const get = (id: string): Lesson | undefined => {
    const row = db.prepare("SELECT record FROM lessons WHERE id=?").get(id);
    return row && lesson.parse(recordOf(row));
  };
  const save = (value: Lesson) =>
    void db
      .prepare("UPDATE lessons SET record=? WHERE id=?")
      .run(JSON.stringify(value), value.id);
  const refuse = (value: RefusedRule) =>
    void db
      .prepare("INSERT OR REPLACE INTO refusedRules VALUES (?,?,?)")
      .run(value.id, value.projectId, JSON.stringify(value));
  // The latest first.
  const of = (projectId: string): Lesson[] =>
    db
      .prepare(
        "SELECT record FROM lessons WHERE projectId=? ORDER BY rowid DESC",
      )
      .all(projectId)
      .map((row) => lesson.parse(recordOf(row)));
  return {
    get,
    of,
    // The latest one of each project.
    list: (): Lesson[] =>
      db
        .prepare(
          "SELECT record FROM lessons WHERE rowid IN (SELECT max(rowid) FROM lessons GROUP BY projectId) ORDER BY rowid",
        )
        .all()
        .map((row) => lesson.parse(recordOf(row))),
    add: (value: Lesson) =>
      void db
        .prepare("INSERT INTO lessons VALUES (?,?,?)")
        .run(value.id, value.projectId, JSON.stringify(value)),
    // For one that started nothing.
    remove: (id: string) =>
      void db.prepare("DELETE FROM lessons WHERE id=?").run(id),
    // Changes nothing when it is not in one of these states any more. Nothing waits
    // between the read and the write.
    change(
      id: string,
      from: LessonState["kind"][],
      value: Partial<Omit<Lesson, "id">>,
      {
        refused = [],
        forget = [],
      }: {
        refused?: RefusedRule[];
        // The IDs of those that nobody has to remember as refused any more.
        forget?: string[];
      } = {},
    ): boolean {
      const known = get(id);
      if (!known || !from.includes(known.state.kind)) return false;
      transaction(db, () => {
        save({ ...known, ...value });
        for (const rule of forget)
          db.prepare("DELETE FROM refusedRules WHERE id=?").run(rule);
        // After the others, because an undo can bring one of them back.
        refused.forEach(refuse);
      });
      return true;
    },
    refusedOf: (projectId: string): RefusedRule[] =>
      db
        .prepare(
          "SELECT record FROM refusedRules WHERE projectId=? ORDER BY rowid",
        )
        .all(projectId)
        .map((row) => refusedRule.parse(recordOf(row))),
    weekly: (): string[] =>
      db
        .prepare("SELECT projectId FROM weeklyLessons ORDER BY rowid")
        .all()
        .map((row) => z.string().parse(row.projectId)),
    setWeekly: (projectId: string, on: boolean) =>
      void db
        .prepare(
          on
            ? "INSERT OR IGNORE INTO weeklyLessons VALUES (?)"
            : "DELETE FROM weeklyLessons WHERE projectId=?",
        )
        .run(projectId),
    // Only the hash, so the database cannot give a key away. A start that is tried again
    // has a new key.
    saveKey: (id: string, hash: string) =>
      void db
        .prepare("INSERT OR REPLACE INTO lessonKeys VALUES (?,?)")
        .run(id, hash),
    lessonOf(hash: string): string | undefined {
      const row = db
        .prepare("SELECT id FROM lessonKeys WHERE hash=?")
        .get(hash);
      return row && z.string().parse(row.id);
    },
    close: () => db.close(),
  };
}

export type Lessons = ReturnType<typeof openLessons>;
