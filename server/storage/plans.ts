import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { plan, type Plan, type PlanState } from "../../shared/schema/plans.ts";

export function openPlans(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS plansPaused (
      id INTEGER PRIMARY KEY CHECK (id = 1)
    ) STRICT;
  `);
  const parse = (row: Record<string, unknown>) =>
    plan.parse(JSON.parse(z.string().parse(row.record)));
  return {
    // The oldest first.
    list: (): Plan[] =>
      db.prepare("SELECT record FROM plans ORDER BY rowid").all().map(parse),
    get(id: string): Plan | undefined {
      const row = db.prepare("SELECT record FROM plans WHERE id=?").get(id);
      return row && parse(row);
    },
    // Both or neither, or a crash would lose the plan or keep it twice.
    add(value: Plan, replaces?: string) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (replaces) db.prepare("DELETE FROM plans WHERE id=?").run(replaces);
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
    remove(id: string) {
      db.prepare("DELETE FROM plans WHERE id=?").run(id);
    },
    paused: () => !!db.prepare("SELECT 1 FROM plansPaused").get(),
    pause(paused: boolean) {
      db.exec(
        paused
          ? "INSERT OR IGNORE INTO plansPaused VALUES (1)"
          : "DELETE FROM plansPaused",
      );
    },
    close: () => db.close(),
  };
}

export type Plans = ReturnType<typeof openPlans>;
