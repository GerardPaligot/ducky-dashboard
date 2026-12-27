import { type DatabaseSync } from "node:sqlite";

// All that `write` does is stored, or nothing.
export function transaction(db: DatabaseSync, write: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try {
    write();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
