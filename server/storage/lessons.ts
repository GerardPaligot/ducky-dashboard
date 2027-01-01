import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import {
  learnedRule,
  ruleLook,
  type LearnedRule,
  type RuleLook,
} from "../../shared/schema/learned-rules.ts";
import {
  lesson,
  refusedRule,
  type Lesson,
  type LessonRule,
  type LessonState,
  type RefusedRule,
} from "../../shared/schema/lessons.ts";
import {
  teamLesson,
  type TeamLesson,
} from "../../shared/schema/team-lessons.ts";
import { garden, raiseFormat } from "./format.ts";
import { recordOf, recordsIn } from "./records.ts";
import { transaction } from "./transaction.ts";

// What an answer or a merge changes in a rule that Ducky follows.
export type RuleChange = Pick<LearnedRule, "id"> &
  Partial<Pick<LearnedRule, "before" | "end" | "place" | "subjects">>;

// What was learned from the reviews. An older release ignores these tables, and then learns
// nothing.
export function openLessons(path: At) {
  const db = openDatabase(path);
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
    CREATE TABLE IF NOT EXISTS learnedRules (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ruleLooks (
      lesson TEXT NOT NULL, rule TEXT NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY (lesson, rule)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS teamLessons (
      id TEXT PRIMARY KEY, team TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
  `);
  const lessons = recordsIn<Lesson>(db, "lessons", lesson);
  const learned = recordsIn<LearnedRule>(db, "learnedRules", learnedRule);
  let version = 0;
  // One that ended meanwhile stays as it is.
  const changeRule = ({ id, ...change }: RuleChange) => {
    const known = learned.get(id);
    if (known && !known.end) learned.save({ ...known, ...change });
  };
  const readTeam = createRows(teamLesson);
  const everyTeam = db.kept(
    "SELECT id, record FROM teamLessons ORDER BY rowid",
    readTeam,
  );
  const looks = db.kept(
    "SELECT json_array(l.lesson, l.rule) AS id, l.record FROM ruleLooks l JOIN learnedRules r ON r.id = l.rule WHERE r.projectId=? ORDER BY l.rowid",
    createRows(ruleLook),
  );
  const weeks = db.kept(
    "SELECT projectId FROM weeklyLessons ORDER BY rowid",
    (rows) => rows.map((row) => z.string().parse(row.projectId)),
  );
  const saveTeam = (value: TeamLesson) =>
    db
      .prepare(
        "INSERT INTO teamLessons VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
      )
      .run(value.id, value.team, JSON.stringify(value));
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
        looks = [],
        rules = [],
        team = [],
      }: {
        refused?: RefusedRule[];
        // What the answer says about the rules that Ducky follows.
        looks?: RuleLook[];
        rules?: RuleChange[];
        // The IDs of those that nobody has to remember as refused any more.
        forget?: string[];
        // The lessons of the team that this answer changes.
        team?: TeamLesson[];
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
        rules.forEach(changeRule);
        for (const look of looks)
          db.prepare("INSERT OR REPLACE INTO ruleLooks VALUES (?,?,?)").run(
            ...([look.lesson, look.rule, JSON.stringify(look)] as const),
          );
        team.forEach(saveTeam);
      });
      version++;
      return true;
    },
    refusedOf: (projectId: string): RefusedRule[] =>
      db
        .prepare(
          "SELECT record FROM refusedRules WHERE projectId=? ORDER BY rowid",
        )
        .all(projectId)
        .map((row) => refusedRule.parse(recordOf(row))),
    // Another number after each write that can change the rules that Ducky follows. Only
    // this process writes them.
    learnedVersion: () => version,
    // The merged rules of a project, the oldest first, also those that ended.
    learnedOf: (projectId: string): LearnedRule[] =>
      learned.of(projectId).reverse(),
    looksOf: (projectId: string): RuleLook[] => looks(projectId),
    // The rules that a merge brought, and what it changed in others. The same merge twice
    // changes nothing.
    learn(added: LearnedRule[], changed: RuleChange[]) {
      transaction(db, () => {
        for (const rule of added) if (!learned.get(rule.id)) learned.add(rule);
        changed.forEach(changeRule);
      });
      version++;
    },
    // The lessons of one team, the oldest first.
    teamLessonsOf: (team: string): TeamLesson[] =>
      readTeam(
        db
          .prepare(
            "SELECT id, record FROM teamLessons WHERE team=? ORDER BY rowid",
          )
          .all(team),
      ),
    teamLesson: (id: string): TeamLesson | undefined =>
      readTeam(
        db.prepare("SELECT id, record FROM teamLessons WHERE id=?").all(id),
      )[0],
    teamLessonsList: (): TeamLesson[] => everyTeam(),
    saveTeamLessons: (list: TeamLesson[]) =>
      transaction(db, () => list.forEach(saveTeam)),
    weekly: (): string[] => weeks(),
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
