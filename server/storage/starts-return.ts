import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { hasStarted, isOver, withoutLeft } from "../../shared/roadmaps.ts";
import { type Roadmap, type Step } from "../../shared/schema/roadmaps.ts";
import { setPaused } from "./plans.ts";

// What a return to another release changes in the current database, while Ducky is stopped.
// The release script calls it. A release that has this file knows several plans.

export const returnReason =
  "Ducky went back to another version while a plan ran. Check your plans, then start planned agents again.";

const cannotKeep =
  "This version of Ducky cannot keep all that this step waited for. Check that those steps are done, then try again.";

const has = (db: DatabaseSync, table: string) =>
  !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
    .get(table);

function change(dbPath: string, work: (db: DatabaseSync) => void) {
  // Opening it would create it.
  if (!existsSync(dbPath)) return;
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  try {
    if (!has(db, "roadmaps")) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      work(db);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }
}

// The other release does not know what this one started or left open in a plan, so the owner
// looks first. It reads only the state, because the record can be of a later release.
export const pauseForReturn = (dbPath: string) =>
  change(dbPath, (db) => {
    const runs = db
      .prepare(
        "SELECT 1 FROM roadmaps WHERE json_extract(record, '$.state.kind') = 'running'",
      )
      .get();
    if (!runs) return;
    db.exec(
      "CREATE TABLE IF NOT EXISTS plansPaused (id INTEGER PRIMARY KEY CHECK (id = 1)) STRICT",
    );
    // The owner can have paused them before, or an earlier return.
    if (!db.prepare("SELECT 1 FROM plansPaused").get())
      setPaused(db, true, returnReason);
  });

const order = ["running", "stopped", "done"];

const isAnswer = ({ state }: Roadmap) =>
  state.kind === "proposed" || state.kind === "refused";

// A step as a release reads it that knows no wait for another plan.
function fitStep(step: Step, waits: Set<string>): Step {
  const { afterPlans: _, state, ...rest } = step;
  if (state.kind !== "stopped")
    return waits.has(step.key) && state.kind === "waiting"
      ? { ...rest, state: { kind: "stopped", reason: cannotKeep } }
      : { ...rest, state };
  const { lost: __, ...kept } = state;
  const isSaid = !waits.has(step.key) || kept.reason.endsWith(cannotKeep);
  return {
    ...rest,
    state: isSaid ? kept : { ...kept, reason: `${kept.reason} ${cannotKeep}` },
  };
}

function fit({ steps, ...plan }: Roadmap): Roadmap {
  // Also what a step got from one that is left out.
  const waits = new Set(
    withoutLeft(steps)
      .filter((s) => s.afterPlans?.length)
      .filter(({ state }) => !hasStarted(state) && !isOver(state))
      .map((s) => s.key),
  );
  return { ...plan, steps: steps.map((s) => fitStep(s, waits)) };
}

// For a release that knows one plan for each project. It takes the first approved one, so
// those that run come first. A project that it can read already does not change.
export const fitOnePlan = (dbPath: string) =>
  change(dbPath, (db) => {
    const all = db
      .prepare("SELECT record FROM roadmaps ORDER BY rowid")
      .all()
      .map((row): Roadmap => JSON.parse(String(row.record)));
    for (const projectId of new Set(all.map((r) => r.projectId))) {
      const own = all.filter((r) => r.projectId === projectId);
      const answers = own.filter(isAnswer);
      if (
        answers.length < 2 &&
        own.length - answers.length < 2 &&
        !own.some((r) => r.steps.some((s) => s.afterPlans))
      )
        continue;
      for (const { id } of own)
        db.prepare("DELETE FROM roadmaps WHERE id=?").run(id);
      const kept = own
        .filter((r) => !isAnswer(r) && !r.dismissed)
        .toSorted(
          (a, b) => order.indexOf(a.state.kind) - order.indexOf(b.state.kind),
        );
      for (const plan of kept)
        db.prepare("INSERT INTO roadmaps VALUES (?,?)").run(
          plan.id,
          JSON.stringify(fit(plan)),
        );
    }
  });
