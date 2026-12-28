import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  design,
  type Design,
  type DesignEnd,
} from "../../shared/schema/designs.ts";
import { raiseForLaunch } from "./format.ts";
import { transaction } from "./transaction.ts";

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
    // The one whose builder has this launch.
    ofWork(requestId: string): Design | undefined {
      const row = db
        .prepare(
          "SELECT record FROM designs WHERE json_extract(record, '$.build.requestId')=?",
        )
        .get(requestId);
      return row && parse(row);
    },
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
      transaction(db, () => {
        for (const other of others)
          replace({ ...other, end: { kind: "stopped", at: value.createdAt } });
        raiseForLaunch(db, value.build);
        db.prepare("INSERT INTO designs VALUES (?,?)").run(
          value.id,
          JSON.stringify(value),
        );
      });
      return () =>
        transaction(db, () => {
          db.prepare("DELETE FROM designs WHERE id=?").run(value.id);
          others.forEach(replace);
        });
    },
    // Without an end, nobody decided.
    setEnd(id: string, end?: DesignEnd) {
      const known = get(id);
      if (known) replace({ ...known, end });
    },
    // The rest that can change: what others said about it, and what holds it back.
    change(
      id: string,
      values: Partial<Pick<Design, "opinions" | "checks" | "returns" | "hold">>,
    ) {
      const known = get(id);
      if (known) replace({ ...known, ...values });
    },
    close: () => db.close(),
  };
}

export type Designs = ReturnType<typeof openDesigns>;
