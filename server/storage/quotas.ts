import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { accountKey } from "../../shared/quotas.ts";
import { quota, type Quota, type Quotas } from "../../shared/schema/quotas.ts";
import { transaction } from "./transaction.ts";

// No window lasts longer, so an older number says nothing.
const keptDays = 31;

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

// What each account used of its subscription, as its tool last said it.
export function openQuotas(path: At) {
  const db = openDatabase(path);
  const has = (table: string) =>
    !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table);
  if (!has("accountUse"))
    transaction(db, () => {
      db.exec(`
        CREATE TABLE accountUse (
          account TEXT PRIMARY KEY, at TEXT NOT NULL, record TEXT NOT NULL
        ) STRICT;
      `);
      // An older release reads every row of its own table, and one of another tool would
      // stop all its starts. So nothing writes there any more.
      if (has("quotas"))
        db.exec(
          "INSERT INTO accountUse SELECT account, at, record FROM quotas",
        );
    });
  return {
    get: (): Quotas => ({
      accounts: db
        .prepare("SELECT record FROM accountUse ORDER BY account")
        .all()
        .map((row) => quota.parse(recordOf(row))),
    }),
    // An account that is missing here keeps its last number.
    remember(found: Quota[]) {
      const add = db.prepare(
        `INSERT INTO accountUse VALUES (?,?,?) ON CONFLICT (account)
         DO UPDATE SET at=excluded.at, record=excluded.record
         WHERE excluded.at >= accountUse.at`,
      );
      for (const one of found)
        add.run(accountKey(one), one.at, JSON.stringify(quota.parse(one)));
      db.prepare("DELETE FROM accountUse WHERE at<?").run(
        new Date(Date.now() - keptDays * 86_400_000).toISOString(),
      );
    },
    close: () => db.close(),
  };
}

export type QuotaStore = ReturnType<typeof openQuotas>;
