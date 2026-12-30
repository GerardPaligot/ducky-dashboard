import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  lesson,
  refusedRule,
  type Lesson,
  type LessonRule,
  type LessonState,
  type RefusedRule,
} from "../../shared/schema/lessons.ts";
import { garden, raiseFormat } from "./format.ts";
import { recordOf, recordsIn } from "./records.ts";
import { transaction } from "./transaction.ts";

// What was learned from the reviews. An older release ignores these tables, and then learns
// nothing.
export function openLessons(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS refusedRules (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS weeklyLessons (
      projectId TEXT PRIMARY KEY
    ) STRICT;
  `);
  const lessons = recordsIn<Lesson>(db, "lessons", lesson);
  // An older release cannot read these two ways to enforce a rule.
  const raiseFor = (rules: LessonRule[]) => {
    if (rules.some((r) => "how" in r && /^(structure|type)$/.test(r.how)))
      raiseFormat(db, garden);
  };
  const refuse = (value: RefusedRule) => {
    raiseFor([value.rule]);
    db.prepare("INSERT OR REPLACE INTO refusedRules VALUES (?,?,?)").run(
      ...([value.id, value.projectId, JSON.stringify(value)] as const),
    );
  };
  return {
    ...lessons,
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
      const known = lessons.get(id);
      if (!known || !from.includes(known.state.kind)) return false;
      transaction(db, () => {
        raiseFor(value.rules ?? []);
        lessons.save({ ...known, ...value });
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
    close: () => db.close(),
  };
}

export type Lessons = ReturnType<typeof openLessons>;
