import { type DatabaseSync } from "node:sqlite";
import { type TaskEndState } from "../../shared/schema/task-ends.ts";
import { has, insert } from "./starts-rows.ts";

// The commands of the owner after a return to an older database. A command can have changed
// or run since, so nothing runs before the owner looked.
export function holdOwn(db: DatabaseSync, theirs?: DatabaseSync) {
  if (has(db, "taskCommands")) {
    const same =
      theirs && has(theirs, "taskCommands")
        ? theirs
            .prepare("SELECT record FROM taskCommands")
            .all()
            .map(({ record }) => record)
        : [];
    db.prepare(
      `UPDATE taskCommands SET record=json_remove(record, '$.confirmedAt')
        WHERE record NOT IN (SELECT value FROM json_each(?))`,
    ).run(JSON.stringify(same));
  }
  if (!has(db, "taskEnds")) return;
  const unknown: TaskEndState = {
    ...{ kind: "unknown", at: new Date().toISOString() },
    reason: "Ducky was restored from a copy. Look at the task first.",
  };
  db.prepare(
    `UPDATE taskEnds SET record=json_set(record, '$.state', json(?))
      WHERE record ->> '$.state.kind' IN ('wanted', 'running')`,
  ).run(JSON.stringify(unknown));
  // The replaced database knows what ran since.
  if (theirs && has(theirs, "taskEnds"))
    for (const row of theirs
      .prepare("SELECT * FROM taskEnds ORDER BY rowid")
      .all())
      insert(db, "taskEnds", row, "OR REPLACE");
}
