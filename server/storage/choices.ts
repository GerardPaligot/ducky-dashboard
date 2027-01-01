import { openDatabase, type At } from "./database.ts";
import {
  choice,
  type Choice,
  type ChoiceUse,
} from "../../shared/schema/choices.ts";
import { transaction } from "./transaction.ts";

const toChoice = (row: Record<string, unknown>): Choice =>
  choice.parse({
    ...row,
    click: row.click === 1,
    runId: row.runId ?? undefined,
    pull: row.pull ?? undefined,
  });

// The decisions of the owner. Only `server/choices.ts` reads them, because some of them must
// reach no prompt. An older release ignores this table.
export function openChoices(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ownChoices (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
      asked TEXT NOT NULL, said TEXT NOT NULL, click INTEGER NOT NULL, runId TEXT,
      pull INTEGER, "use" TEXT NOT NULL
    ) STRICT;
  `);
  const of = (projectId: string): Choice[] =>
    db
      .prepare("SELECT * FROM ownChoices WHERE projectId=? ORDER BY at, id")
      .all(projectId)
      .map(toChoice);
  const mark = (ids: string[], use: ChoiceUse) =>
    ids.forEach((id) =>
      db.prepare('UPDATE ownChoices SET "use"=? WHERE id=?').run(use, id),
    );
  return {
    // The oldest first.
    of,
    get(id: string): Choice | undefined {
      const row = db.prepare("SELECT * FROM ownChoices WHERE id=?").get(id);
      return row && toChoice(row);
    },
    // One that is there already stays as it is.
    add: (values: Omit<Choice, "use">[]) =>
      transaction(db, () => {
        for (const v of values)
          db.prepare(
            "INSERT OR IGNORE INTO ownChoices VALUES (?,?,?,?,?,?,?,?,?,'new')",
          ).run(
            ...([v.id, v.projectId, v.at, v.kind, v.asked, v.said] as const),
            ...([v.click ? 1 : 0, v.runId ?? null, v.pull ?? null] as const),
          );
      }),
    // Reads and marks them with no other change in between.
    pick(projectId: string, use: ChoiceUse, ids: (all: Choice[]) => string[]) {
      let picked: string[] = [];
      transaction(db, () => {
        picked = ids(of(projectId));
        mark(picked, use);
      });
      return picked;
    },
    mark: (ids: string[], use: ChoiceUse) =>
      transaction(db, () => mark(ids, use)),
    close: () => db.close(),
  };
}

export type Choices = ReturnType<typeof openChoices>;
