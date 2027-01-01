import {
  constants,
  DatabaseSync,
  type SQLInputValue,
  type StatementSync,
} from "node:sqlite";
import { freeze } from "./parsed.ts";

// A path, or the connection that the stores share.
export type At = string | Database;

type Row = Record<string, unknown>;
type Value = string | number | null;

// What a query reads and changes, as SQLite says. `all` when it can change every list.
type Uses = { reads: Set<string>; writes: Set<string>; all: boolean };

const writing = [
  constants.SQLITE_INSERT,
  constants.SQLITE_UPDATE,
  constants.SQLITE_DELETE,
];
const changesAll = [
  constants.SQLITE_ALTER_TABLE,
  constants.SQLITE_DROP_TABLE,
  constants.SQLITE_SAVEPOINT,
];

// The one way to the database. It prepares each query once, and knows when a list changed:
// SQLite names the tables of each query, and says when another connection wrote.
export class Database extends DatabaseSync {
  readonly file: string;
  #queries = new Map<string, { query: StatementSync; uses: Uses }>();
  // Of what SQLite prepares now.
  #uses?: Uses;
  // The number of the last change of each table, and of the last one of everything.
  #changes = new Map<string, number>();
  #last = 0;
  #everything = 0;
  #version?: StatementSync;
  #seen: unknown;
  #holders = 0;

  constructor(file: string) {
    super(file);
    this.file = file;
    this.setAuthorizer((action, first) => {
      const uses = this.#uses;
      if (uses) {
        if (action === constants.SQLITE_READ) uses.reads.add(first!);
        else if (writing.includes(action)) uses.writes.add(first!);
        else if (
          changesAll.includes(action) ||
          (action === constants.SQLITE_TRANSACTION && first === "ROLLBACK")
        )
          uses.all = true;
      }
      return constants.SQLITE_OK;
    });
  }

  hold() {
    this.#holders++;
    return this;
  }

  // Ends with the last store that uses it.
  override close() {
    if (--this.#holders > 0) return;
    this.#queries.clear();
    super.close();
  }

  override exec(sql: string) {
    this.#watch((uses) => this.#write(uses, () => super.exec(sql)));
  }

  override prepare(sql: string): StatementSync {
    return this.#known(sql).query;
  }

  // A list that is read again only after one of its tables changed, for each of its values.
  // The caller gets its own array, with the shared records, which are frozen.
  kept<T>(sql: string, make: (rows: Row[]) => T[]) {
    const lists = new Map<string, T[]>();
    let at = -1;
    return (...values: Value[]): T[] => {
      const { query, uses } = this.#known(sql);
      const now = this.#changedAt(uses.reads);
      if (now !== at) lists.clear();
      at = now;
      const key = JSON.stringify(values);
      let list = lists.get(key);
      if (!list) lists.set(key, (list = freeze(make(query.all(...values)))));
      return [...list];
    };
  }

  #watch<T>(work: (uses: Uses) => T): T {
    const before = this.#uses;
    const uses = { reads: new Set<string>(), writes: new Set<string>() };
    try {
      return work((this.#uses = { ...uses, all: false }));
    } finally {
      this.#uses = before;
    }
  }

  // Also after an error, which can undo the whole transaction.
  #write<T>(uses: Uses, work: () => T): T {
    try {
      return work();
    } catch (error) {
      this.#everything = ++this.#last;
      throw error;
    } finally {
      if (uses.all) this.#everything = ++this.#last;
      for (const table of uses.writes) this.#changes.set(table, ++this.#last);
    }
  }

  #known(sql: string) {
    const known = this.#queries.get(sql);
    if (known) return known;
    const made = this.#watch((uses) => ({ query: super.prepare(sql), uses }));
    const { query, uses } = made;
    const isWrite = !!uses.writes.size;
    if (isWrite)
      for (const name of ["all", "get", "run"] as const) {
        const start = query[name].bind(query) as (
          ...values: SQLInputValue[]
        ) => unknown;
        const value = (...values: SQLInputValue[]) =>
          this.#write(uses, () => start(...values));
        Object.defineProperty(query, name, { value });
      }
    // One that still gives rows cannot start again, so each of these has its own.
    const iterate = (...values: SQLInputValue[]) => {
      if (isWrite) throw Error("Use all() for a query that writes.");
      return super.prepare(sql).iterate(...values);
    };
    Object.defineProperty(query, "iterate", { value: iterate });
    this.#queries.set(sql, made);
    return made;
  }

  #changedAt(tables: Set<string>) {
    this.#version ??= super.prepare("PRAGMA data_version");
    const version = this.#version.get()?.data_version;
    // Another connection wrote, and SQLite does not say where.
    if (version !== this.#seen) this.#everything = ++this.#last;
    this.#seen = version;
    const last = [...tables].map((table) => this.#changes.get(table) ?? 0);
    return Math.max(this.#everything, ...last);
  }
}

// Each store holds it until its own `close`.
export const openDatabase = (at: At) =>
  (typeof at === "string" ? new Database(at) : at).hold();
