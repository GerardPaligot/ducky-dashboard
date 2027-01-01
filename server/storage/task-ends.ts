import { DatabaseSync } from "node:sqlite";
import {
  taskEnd,
  type ShownTaskEnd,
  type TaskEnd,
  type TaskEndState,
} from "../../shared/schema/task-ends.ts";
import { recordOf } from "./records.ts";

// The ends of the work on the tasks that a command of the owner marks as done. A change needs
// the state that was seen, so that a command never starts twice for one end.
export function openTaskEnds(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS taskEnds (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const parse = (row: Record<string, unknown>) => taskEnd.parse(recordOf(row));
  const inState = (...kinds: TaskEndState["kind"][]): TaskEnd[] =>
    db
      .prepare(
        "SELECT record FROM taskEnds WHERE record ->> '$.state.kind' IN (SELECT value FROM json_each(?)) ORDER BY rowid",
      )
      .all(JSON.stringify(kinds))
      .map(parse);
  const change = (
    { id, state, tries }: TaskEnd,
    next: Partial<Pick<TaskEnd, "revision" | "state" | "tries" | "url">>,
  ) => {
    const row = db.prepare("SELECT record FROM taskEnds WHERE id=?").get(id);
    return (
      !!row &&
      db
        .prepare(
          "UPDATE taskEnds SET record=? WHERE id=? AND record ->> '$.state.kind'=? AND record ->> '$.tries'=?",
        )
        .run(
          JSON.stringify({ ...parse(row), ...next }),
          ...([id, state.kind, tries] as const),
        ).changes === 1
    );
  };
  return {
    get(id: string): TaskEnd | undefined {
      const row = db.prepare("SELECT record FROM taskEnds WHERE id=?").get(id);
      return row && parse(row);
    },
    inState,
    // Those that are not over, for the pages.
    shown: (): ShownTaskEnd[] =>
      inState("wanted", "running", "failed", "unknown", "yours").map(
        ({ revision: _, ...end }) => end,
      ),
    // The tasks that were closed at this time or later.
    closedSince: (time: number) =>
      new Set(
        db
          .prepare(
            "SELECT record ->> '$.taskId' AS task FROM taskEnds WHERE record ->> '$.state.kind'='done' AND record ->> '$.state.at'>=?",
          )
          .all(new Date(time).toISOString())
          .map(({ task }) => String(task)),
      ),
    // Only `noteEnd` calls it. False when this end is known.
    add: (value: TaskEnd) =>
      db
        .prepare("INSERT OR IGNORE INTO taskEnds VALUES (?,?)")
        .run(value.id, JSON.stringify(value)).changes === 1,
    // False when it changed since it was read.
    change,
    close: () => db.close(),
  };
}

export type TaskEndStore = ReturnType<typeof openTaskEnds>;
