import { createParsed } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { firstLimits, limitsOf, withLimit } from "../../shared/limits.ts";
import {
  limits,
  type LimitRequest,
  type Limits,
} from "../../shared/schema/limits.ts";

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

const sqlOf = (table: string) => `SELECT record FROM ${table} ORDER BY rowid`;

function readLimits(
  read: (table: string) => unknown[],
  parse = (value: unknown) => limits.parse(value),
): Limits {
  const [running = firstLimits.running] = read("macLimit");
  const [account = firstLimits.account] = read("accountLimit");
  const computers = read("computerLimits");
  return parse({
    ...{ running, account, projects: read("projectLimits") },
    ...(computers.length && { computers }),
  });
}

export function saveLimit(db: DatabaseSync, request: LimitRequest) {
  const read = (table: string) => db.prepare(sqlOf(table)).all().map(recordOf);
  const next = withLimit(readLimits(read), request);
  if (request.type === "mac")
    db.prepare("INSERT OR REPLACE INTO macLimit VALUES (1,?)").run(
      JSON.stringify(next.running),
    );
  else if (request.type === "account")
    db.prepare("INSERT OR REPLACE INTO accountLimit VALUES (1,?)").run(
      JSON.stringify(next.account),
    );
  else if (request.type === "computer")
    db.prepare("INSERT OR REPLACE INTO computerLimits VALUES (?,?)").run(
      request.id,
      JSON.stringify({ id: request.id, running: request.running }),
    );
  else
    db.prepare("INSERT OR REPLACE INTO projectLimits VALUES (?,?)").run(
      request.sourceId,
      JSON.stringify(limitsOf(next, request.sourceId)),
    );
}

// How many agents work at the same time, and how many bots review. In tables of their
// own, because an older release cannot read a workflow with another field.
export function openLimits(path: At) {
  const db = openDatabase(path);
  const kept = createParsed(limits);
  db.exec(`
    CREATE TABLE IF NOT EXISTS macLimit (
      id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS accountLimit (
      id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS projectLimits (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS computerLimits (
      computer TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const tables = [
    "macLimit",
    "accountLimit",
    "computerLimits",
    "projectLimits",
  ];
  const rows = Object.fromEntries(
    tables.map((table) => [
      table,
      db.kept(sqlOf(table), (found) => found.map(recordOf)),
    ]),
  );
  return {
    get: () =>
      readLimits(
        (table) => rows[table](),
        (value) => kept("limits", JSON.stringify(value)),
      ),
    save: (request: LimitRequest) => saveLimit(db, request),
    close: () => db.close(),
  };
}

export type LimitStore = ReturnType<typeof openLimits>;
