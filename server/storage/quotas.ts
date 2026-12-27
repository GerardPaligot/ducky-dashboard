import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { accountKey, firstQuotaLimit } from "../../shared/quotas.ts";
import {
  quota,
  quotaLimit,
  type Quota,
  type QuotaLimit,
  type Quotas,
} from "../../shared/schema/quotas.ts";

// No window lasts longer, so an older number says nothing.
const keptDays = 31;

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

// What each account used of its subscription, as its tool last said it, and from which
// percentage Ducky waits. In tables of their own, because an older release ignores them.
export function openQuotas(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS quotas (
      account TEXT PRIMARY KEY, at TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS quotaLimit (
      id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL
    ) STRICT;
  `);
  return {
    get(): Quotas {
      const limit = db.prepare("SELECT record FROM quotaLimit").get();
      return {
        limit: limit ? quotaLimit.parse(recordOf(limit)) : firstQuotaLimit,
        accounts: db
          .prepare("SELECT record FROM quotas ORDER BY account")
          .all()
          .map((row) => quota.parse(recordOf(row))),
      };
    },
    // An account that is missing here keeps its last number.
    remember(found: Quota[]) {
      const add = db.prepare(
        `INSERT INTO quotas VALUES (?,?,?) ON CONFLICT (account)
         DO UPDATE SET at=excluded.at, record=excluded.record
         WHERE excluded.at >= quotas.at`,
      );
      for (const one of found)
        add.run(accountKey(one), one.at, JSON.stringify(quota.parse(one)));
      db.prepare("DELETE FROM quotas WHERE at<?").run(
        new Date(Date.now() - keptDays * 86_400_000).toISOString(),
      );
    },
    setLimit(limit: QuotaLimit) {
      db.prepare("INSERT OR REPLACE INTO quotaLimit VALUES (1,?)").run(
        JSON.stringify(limit),
      );
    },
    close: () => db.close(),
  };
}

export type QuotaStore = ReturnType<typeof openQuotas>;
