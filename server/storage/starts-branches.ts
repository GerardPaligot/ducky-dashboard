import { type DatabaseSync } from "node:sqlite";
import { branchName } from "../../shared/schema/branches.ts";
import { branchNames, raiseFormat } from "./format.ts";
import { has, insert, recordOf } from "./starts-rows.ts";

// The names of the branches, with the keys to ask for one. A name of the copy can have been
// taken back since, and one that was pushed since has no other proof.
export function takeBranches(db: DatabaseSync, theirs: DatabaseSync) {
  // An older release never made this table, and does not get them.
  if (!has(db, "branchNames") || !has(theirs, "branchNames")) return;
  const linked = db
    .prepare("SELECT sourceId FROM projects")
    .all()
    .map((p) => p.sourceId);
  db.exec("DELETE FROM branchNames; DELETE FROM branchKeys");
  let taken = false;
  for (const row of theirs
    .prepare("SELECT * FROM branchNames ORDER BY rowid")
    .all()) {
    if (!linked.includes(branchName.parse(recordOf(row)).sourceId)) continue;
    insert(db, "branchNames", row);
    taken = true;
  }
  if (taken) raiseFormat(db, branchNames);
  // A launch can have its key before it has a name.
  for (const row of theirs.prepare("SELECT * FROM branchKeys").all())
    insert(db, "branchKeys", row);
}
