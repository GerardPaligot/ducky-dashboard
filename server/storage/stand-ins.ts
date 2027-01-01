import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { type ComputerId, computerId } from "../../shared/places.ts";
import { accountId } from "../../shared/schema/accounts.ts";
import { accountRef } from "../../shared/schema/quotas.ts";

const known = z
  .string()
  .nullable()
  .transform((owner) => owner ?? undefined);

const row = accountRef.extend({
  computer: computerId,
  // Its ID on that computer.
  other: accountId,
  // Whose both were when the owner allowed it. Undefined when nobody could say it. The same
  // ID can later be the one of somebody else.
  ...{ owner: known, otherOwner: known },
});

export type StandIn = z.infer<typeof row>;
type Key = Pick<StandIn, "computer" | "orchestrator" | "provider" | "account">;

// The accounts that the owner allowed on another computer, in place of one of this Mac.
export function openStandIns(path: At) {
  const db = openDatabase(path);
  db.exec(`CREATE TABLE IF NOT EXISTS standIns (
    computer TEXT NOT NULL, orchestrator TEXT NOT NULL, provider TEXT NOT NULL,
    account TEXT NOT NULL, owner TEXT, other TEXT NOT NULL, otherOwner TEXT,
    PRIMARY KEY (computer, orchestrator, provider, account)
  ) STRICT`);
  const isIt = "computer=? AND orchestrator=? AND provider=? AND account=?";
  const valuesOf = ({ account, computer, orchestrator, provider }: Key) =>
    [computer, orchestrator, provider, account] as const;
  return {
    list: (computer?: ComputerId): StandIn[] =>
      db
        .prepare("SELECT * FROM standIns WHERE ? IS NULL OR computer=?")
        .all(computer ?? null, computer ?? null)
        .map((found) => row.parse(found)),
    get(key: Key): StandIn | undefined {
      const found = db
        .prepare(`SELECT * FROM standIns WHERE ${isIt}`)
        .get(...valuesOf(key));
      return found && row.parse(found);
    },
    set({ other, otherOwner, owner, ...key }: StandIn) {
      db.prepare("INSERT OR REPLACE INTO standIns VALUES (?,?,?,?,?,?,?)").run(
        ...valuesOf(key),
        ...[owner ?? null, other, otherOwner ?? null],
      );
    },
    remove: (key: Key) =>
      void db
        .prepare(`DELETE FROM standIns WHERE ${isIt}`)
        .run(...valuesOf(key)),
    close: () => db.close(),
  };
}

export type StandIns = ReturnType<typeof openStandIns>;
