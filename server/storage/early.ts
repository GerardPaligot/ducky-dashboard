import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { early } from "../../shared/schema/early.ts";
import { transaction } from "./transaction.ts";

const holder = z.object({ early: early.pick({ from: true }) });

// Puts the new launch of an earlier step in the place of its old one, wherever something
// started from its code.
export const moveEarly = (
  db: DatabaseSync,
  table: "designs" | "workflowRuns",
  from: string,
  to: string,
) =>
  transaction(db, () => {
    for (const { id, record } of db
      .prepare(
        `SELECT id, record FROM ${table} WHERE record -> '$.early' IS NOT NULL`,
      )
      .all()) {
      const known = holder.parse(JSON.parse(z.string().parse(record)));
      const moved = known.early.from.map((f) =>
        f.id === from ? { ...f, id: to } : f,
      );
      db.prepare(
        `UPDATE ${table} SET record=json_set(record, '$.early.from', json(?)) WHERE id=?`,
      ).run(JSON.stringify(moved), id);
    }
  });
