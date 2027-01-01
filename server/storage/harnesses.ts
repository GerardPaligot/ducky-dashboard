import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  savedHarness,
  type Harness,
  type SavedHarness,
} from "../../shared/schema/harness.ts";
import { teamId } from "../../shared/schema/team.ts";
import { has } from "./starts-rows.ts";
import { transaction } from "./transaction.ts";

const table = "harnesses";

// What every bot started with before the owner could choose. Only the update writes it.
export const earlier: Harness = {
  kind: "custom",
  plugins: { claude: "dstack", codex: "dstack" },
  uses: {
    build: { skill: "auto" },
    design: { skill: "architect" },
    challenge: { skill: "interrogate" },
    performance: {
      skill: "auto",
      note: "Follow the Perf issue playbook of dstack:auto, its playbook for performance issues, with these rules.",
    },
  },
};

export const saveHarness = (
  db: DatabaseSync,
  { harness, place }: SavedHarness,
) =>
  void db
    .prepare(
      `INSERT INTO ${table} VALUES (?,?) ON CONFLICT(place) DO UPDATE SET record=excluded.record`,
    )
    .run(place, JSON.stringify({ place, harness }));

export const removeHarness = (db: DatabaseSync, place: string) =>
  void db.prepare(`DELETE FROM ${table} WHERE place=?`).run(place);

const idsIn = (db: DatabaseSync, from: string, id: string) =>
  has(db, from)
    ? db
        .prepare(`SELECT ${id} AS id FROM ${from}`)
        .all()
        .map((row) => z.string().parse(row.id))
    : [];

// Whether this installation did something before its first start with this version.
export const wasUsed = (db: DatabaseSync) =>
  ["selection", "projects", "bots", "assignments", "globalRuns"].some(
    (name) =>
      has(db, name) && db.prepare(`SELECT 1 FROM ${name} LIMIT 1`).get(),
  );

// The harness of each team and of each project that has its own. In a table of its own, because
// an older release ignores it and then starts what it always did.
export function openHarnesses(path: At) {
  const db = openDatabase(path);
  const keptList = db.kept(
    `SELECT place AS id, record FROM ${table} ORDER BY rowid`,
    createRows(savedHarness),
  );
  let there = false;
  return {
    list: (): SavedHarness[] => ((there ||= has(db, table)) ? keptList() : []),
    // Once, at the first start with this table and after the teams are repaired. The table says
    // that it is done, so a choice of the owner is never replaced. An installation that was
    // used before keeps what its bots start with.
    adopt() {
      transaction(db, () => {
        if (has(db, table)) return;
        db.exec(
          `CREATE TABLE ${table} (place TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT`,
        );
        if (!wasUsed(db)) return;
        const following = new Set([
          ...idsIn(db, "follows", "sourceId"),
          ...idsIn(db, "teamFollows", "sourceId"),
        ]);
        const places = new Set([
          teamId,
          ...idsIn(db, "teams", "id"),
          ...idsIn(db, "selection", "id").filter((id) => !following.has(id)),
        ]);
        for (const place of places)
          saveHarness(db, { place, harness: earlier });
      });
    },
    save: (value: SavedHarness) => saveHarness(db, value),
    remove: (place: string) => removeHarness(db, place),
    close: () => db.close(),
  };
}
