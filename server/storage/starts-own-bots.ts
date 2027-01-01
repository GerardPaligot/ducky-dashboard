import { type DatabaseSync } from "node:sqlite";
import { ownStart, type OwnStart } from "../../shared/schema/own-bots.ts";
import { ownBots, raiseFormat } from "./format.ts";
import { has, insert, recordOf } from "./starts-rows.ts";

// Without `ownDefaults`, which only the first start of an installation writes.
const tables = [
  ...["projectEvents", "eventStates", "ownCursors", "ownQuestions"],
  ...["ownStarts", "ownUsed", "ownPauses"],
];

// The bots of the owner read each event once, so what they read and started since the copy
// takes the place of what the copy says. Gives the launches that this names.
export function takeOwnBots(db: DatabaseSync, theirs: DatabaseSync) {
  // An older release never made these tables, and does not get them.
  if (tables.some((table) => !has(db, table) || !has(theirs, table))) return [];
  for (const table of tables) {
    db.exec(`DELETE FROM ${table}`);
    for (const row of theirs
      .prepare(`SELECT * FROM ${table} ORDER BY rowid`)
      .all())
      insert(db, table, row);
  }
  // The number of a deleted event is never used again, because a cursor can be there.
  // The same for those of the scripts, which `eventStates` has a cursor for.
  for (const table of ["projectEvents", "events"]) {
    const last = theirs
      .prepare("SELECT seq FROM sqlite_sequence WHERE name=?")
      .get(table);
    if (!last) continue;
    db.prepare("DELETE FROM sqlite_sequence WHERE name=?").run(table);
    db.prepare("INSERT INTO sqlite_sequence VALUES (?,?)").run(table, last.seq);
  }
  const launches = ["ownQuestions", "ownStarts"].flatMap((table) =>
    db
      .prepare(`SELECT id FROM ${table}`)
      .all()
      .map((row) => String(row.id)),
  );
  if (launches.length) raiseFormat(db, ownBots);
  return launches;
}

export const plannedOwn = (db: DatabaseSync): OwnStart[] =>
  !has(db, "ownStarts")
    ? []
    : db
        .prepare(
          "SELECT record FROM ownStarts WHERE record ->> '$.state.kind' <> 'over'",
        )
        .all()
        .map((row) => ownStart.parse(recordOf(row)));
