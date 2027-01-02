import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { mergingOf } from "../../shared/final.ts";
import {
  answering,
  type Answering,
  type AnswererChoice,
} from "../../shared/schema/blocks.ts";
import {
  approving,
  type Approving,
  merging,
  type Merging,
} from "../../shared/schema/checks.ts";
import { ownerFirst, raiseFormat } from "./format.ts";

const list = (db: DatabaseSync): Merging[] =>
  db
    .prepare("SELECT record FROM merging ORDER BY rowid")
    .all()
    .map((row) => merging.parse(JSON.parse(z.string().parse(row.record))));

const save = (db: DatabaseSync, value: Merging) =>
  db
    .prepare(
      "INSERT INTO merging VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET record=excluded.record",
    )
    .run(value.sourceId, JSON.stringify(value));

export function setMerger(
  db: DatabaseSync,
  sourceId: string,
  by: Merging["by"],
) {
  const known = mergingOf(list(db), sourceId);
  // Choosing it once more must not cancel the answers since the first time.
  if (known.by === by) return;
  const since = by === "lead" ? new Date().toISOString() : undefined;
  save(db, { ...known, by, since });
}

export const setGuarded = (
  db: DatabaseSync,
  sourceId: string,
  guarded: string[],
) => void save(db, { ...mergingOf(list(db), sourceId), guarded });

// How the choice "later" is stored. An older release reads it as the owner, and drops the
// rest where it can.
const written = <T extends { by: string }>({ by, ...rest }: T) =>
  JSON.stringify(
    by === "later" ? { ...rest, by: "you", then: "lead" } : { ...rest, by },
  );

const stored = z.looseObject({ then: z.literal("lead").optional() });

function asWritten({ then, ...rest }: z.infer<typeof stored>) {
  return then ? { ...rest, by: "later" } : rest;
}

export const listAnswering = (db: DatabaseSync): Answering[] =>
  db
    .prepare("SELECT record FROM answering ORDER BY rowid")
    .all()
    .map((row) =>
      answering.parse(
        asWritten(stored.parse(JSON.parse(z.string().parse(row.record)))),
      ),
    );

export function setAnswerer(
  db: DatabaseSync,
  sourceId: string,
  by: AnswererChoice,
) {
  if (by === "team") {
    db.prepare("DELETE FROM answering WHERE sourceId=?").run(sourceId);
    return;
  }
  db.prepare("INSERT OR REPLACE INTO answering VALUES (?,?)").run(
    sourceId,
    written<Answering>({ sourceId, by }),
  );
}

// For a project whose owner chose nothing. A choice that is there stays.
export const setFirstAnswerer = (db: DatabaseSync, sourceId: string) =>
  void db
    .prepare("INSERT INTO answering VALUES (?,?) ON CONFLICT DO NOTHING")
    .run(
      sourceId,
      JSON.stringify({ sourceId, by: "you", first: true } satisfies Answering),
    );

export function setApprover(db: DatabaseSync, value: Approving) {
  // An older release refuses every choice when one of them has another field.
  if (value.by === "later") raiseFormat(db, ownerFirst);
  db.prepare("INSERT OR REPLACE INTO approving VALUES (?,?)").run(
    value.sourceId,
    written(value),
  );
}

// Who merges, who answers a blocked agent and who approves a design in each checkout, and
// which check, look or lesson each key belongs to. In tables of their own, because an older release cannot read a workflow with another field.
export function openChecks(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS merging (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS answering (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    -- Without a row, it follows the bots of the project.
    CREATE TABLE IF NOT EXISTS approving (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS checkKeys (
      requestId TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE
    ) STRICT;
  `);
  const records = (table: string) =>
    `SELECT sourceId AS id, record FROM ${table} ORDER BY rowid`;
  const merges = db.kept(records("merging"), createRows(merging));
  const answers = db.kept(
    records("answering"),
    createRows(stored.transform((row) => answering.parse(asWritten(row)))),
  );
  const approves = db.kept(
    records("approving"),
    createRows(stored.transform((row) => approving.parse(asWritten(row)))),
  );
  const of = (sourceId: string) => mergingOf(merges(), sourceId);
  return {
    merging: () => merges(),
    mergingOf: of,
    setMerger: (sourceId: string, by: Merging["by"]) =>
      setMerger(db, sourceId, by),
    setGuarded: (sourceId: string, guarded: string[]) =>
      setGuarded(db, sourceId, guarded),
    answering: () => answers(),
    setAnswerer: (sourceId: string, by: AnswererChoice) =>
      setAnswerer(db, sourceId, by),
    setFirstAnswerer: (sourceId: string) => setFirstAnswerer(db, sourceId),
    approving: () => approves(),
    setApprover: (value: Approving) => setApprover(db, value),
    // Only the hash, so the database cannot give a key away. A start that is tried again
    // has a new key.
    saveKey(requestId: string, hash: string) {
      db.prepare("INSERT OR REPLACE INTO checkKeys VALUES (?,?)").run(
        requestId,
        hash,
      );
    },
    ownerOf(hash: string): string | undefined {
      const row = db
        .prepare("SELECT requestId FROM checkKeys WHERE hash=?")
        .get(hash);
      return row && z.string().parse(row.requestId);
    },
    close: () => db.close(),
  };
}
