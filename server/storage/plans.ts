import { createParsed } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { plan, type Plan, type PlanState } from "../../shared/schema/plans.ts";
import { raiseForLaunch } from "./format.ts";

// A table of its own, because an older release cannot write in one that changed.
const reasonTable = `
  CREATE TABLE IF NOT EXISTS plansPauseReason (
    id INTEGER PRIMARY KEY CHECK (id = 1), reason TEXT NOT NULL
  ) STRICT;`;

// The switch of the planned starts. `reason` when Ducky pauses them itself.
export function setPaused(db: DatabaseSync, paused: boolean, reason?: string) {
  db.exec(reasonTable + "DELETE FROM plansPauseReason");
  db.exec(
    paused
      ? "INSERT OR IGNORE INTO plansPaused VALUES (1)"
      : "DELETE FROM plansPaused",
  );
  if (paused && reason)
    db.prepare("INSERT INTO plansPauseReason VALUES (1,?)").run(reason);
}

export function openPlans(path: At) {
  const db = openDatabase(path);
  const toKept = createParsed(plan);
  const isPaused = db.kept("SELECT 1 FROM plansPaused", (rows) => rows);
  const keptList = db.kept(
    "SELECT id, record FROM plans ORDER BY rowid",
    (rows) => rows.map((row) => toKept(row.id, row.record)),
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS plansPaused (
      id INTEGER PRIMARY KEY CHECK (id = 1)
    ) STRICT;
    ${reasonTable}
  `);
  const parse = (row: Record<string, unknown>) =>
    plan.parse(JSON.parse(z.string().parse(row.record)));
  const why = db.kept("SELECT reason FROM plansPauseReason", (rows) =>
    rows.map((row) => z.string().parse(row.reason)),
  );
  return {
    // The oldest first.
    list: (): Plan[] => keptList(),
    get(id: string): Plan | undefined {
      const row = db.prepare("SELECT record FROM plans WHERE id=?").get(id);
      return row && parse(row);
    },
    // Both or neither, or a crash would lose the plan or keep it twice.
    add(value: Plan, replaces?: string) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (replaces) db.prepare("DELETE FROM plans WHERE id=?").run(replaces);
        raiseForLaunch(db, value.request);
        db.prepare("INSERT INTO plans VALUES (?,?)").run(
          value.id,
          JSON.stringify(value),
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    // Does nothing for a plan that was cancelled meanwhile.
    setState(id: string, state: PlanState) {
      db.prepare(
        "UPDATE plans SET record=json_set(record, '$.state', json(?)) WHERE id=?",
      ).run(JSON.stringify(state), id);
    },
    // It goes on without a question once nobody works on its task.
    wait(id: string, state: PlanState) {
      db.prepare(
        "UPDATE plans SET record=json_set(record, '$.state', json(?), '$.afterOthers', json('true')) WHERE id=?",
      ).run(JSON.stringify(state), id);
    },
    remove(id: string) {
      db.prepare("DELETE FROM plans WHERE id=?").run(id);
    },
    paused: () => !!isPaused().length,
    // Why Ducky paused them itself. Undefined when the owner did.
    reason: (): string | undefined => why()[0],
    pause: (paused: boolean) => setPaused(db, paused),
    close: () => db.close(),
  };
}

export type Plans = ReturnType<typeof openPlans>;
