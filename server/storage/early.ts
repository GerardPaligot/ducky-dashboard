import { type DatabaseSync } from "node:sqlite";

// Puts the new launch of an earlier step in the place of its old one, wherever something
// started from its code.
export const moveEarly = (
  db: DatabaseSync,
  table: "designs" | "workflowRuns",
  from: string,
  to: string,
) =>
  void db
    .prepare(
      `UPDATE ${table} SET record=json_set(record, '$.early.from', json((
        SELECT json_group_array(json(
          iif(value ->> '$.id'=$from, json_set(value, '$.id', $to), value)))
        FROM json_each(record, '$.early.from'))))
      WHERE record ->> '$.early' IS NOT NULL`,
    )
    .run({ from, to });
