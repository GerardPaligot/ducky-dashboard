import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  design,
  type Design,
  type DesignEnd,
  type Opinion,
} from "../../shared/schema/designs.ts";
import { raiseForReviewers } from "./format.ts";

// The designs of the tasks, each with the copy that the owner approved.
export function openDesigns(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS designs (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const parse = (row: Record<string, unknown>) =>
    design.parse(JSON.parse(z.string().parse(row.record)));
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
  const replace = (value: Design) =>
    db
      .prepare("UPDATE designs SET record=? WHERE id=?")
      .run(JSON.stringify(value), value.id);
  const get = (id: string): Design | undefined => {
    const row = db.prepare("SELECT record FROM designs WHERE id=?").get(id);
    return row && parse(row);
  };
  return {
    get,
    // The latest first.
    all: (): Design[] =>
      db
        .prepare("SELECT record FROM designs ORDER BY rowid DESC")
        .all()
        .map(parse),
    // The latest one of each task, the latest first.
    latest: (): Design[] =>
      db
        .prepare(
          `SELECT record FROM designs WHERE rowid IN
            (SELECT max(rowid) FROM designs
            GROUP BY json_extract(record, '$.taskId'))
          ORDER BY rowid DESC`,
        )
        .all()
        .map(parse),
    // Takes the place of the open ones of the task. The answer undoes it, for a launch
    // that started nothing.
    add(value: Design, isOpen: (design: Design) => boolean) {
      const others = db
        .prepare(
          "SELECT record FROM designs WHERE json_extract(record, '$.taskId')=?",
        )
        .all(value.taskId)
        .map(parse)
        .filter(isOpen);
      transaction(() => {
        for (const other of others)
          replace({ ...other, end: { kind: "stopped", at: value.createdAt } });
        raiseForReviewers(db, value.build.workflow?.review);
        db.prepare("INSERT INTO designs VALUES (?,?)").run(
          value.id,
          JSON.stringify(value),
        );
      });
      return () =>
        transaction(() => {
          db.prepare("DELETE FROM designs WHERE id=?").run(value.id);
          others.forEach(replace);
        });
    },
    // Without an end, nobody decided.
    setEnd(id: string, end?: DesignEnd) {
      const known = get(id);
      if (known) replace({ ...known, end });
    },
    setOpinions(id: string, opinions?: Opinion[]) {
      const known = get(id);
      if (known) replace({ ...known, opinions });
    },
    close: () => db.close(),
  };
}

export type Designs = ReturnType<typeof openDesigns>;
