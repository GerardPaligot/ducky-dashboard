import { type DatabaseSync } from "node:sqlite";
import { type ComputerId } from "../../shared/places.ts";
import { checkout, type Checkout } from "../../shared/schema/computers.ts";
import { computers, raiseFormat } from "./format.ts";
import { transaction } from "./transaction.ts";

// Where each project is on the other computers. The folder of this Mac has no row, because
// it is the first folder of the project.
export function checkoutsIn(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS checkouts (
      home TEXT NOT NULL, computer TEXT NOT NULL, root TEXT NOT NULL,
      workspaceId TEXT NOT NULL, runs INTEGER NOT NULL,
      PRIMARY KEY (home, computer)
    ) STRICT;
  `);
  const read = (rows: Record<string, unknown>[]): Checkout[] =>
    rows.map((row) => checkout.parse({ ...row, runs: row.runs === 1 }));
  return {
    // Those of removed projects too.
    checkouts: () =>
      read(db.prepare("SELECT * FROM checkouts ORDER BY home, computer").all()),
    checkoutsOf: (home: string) =>
      read(
        db
          .prepare("SELECT * FROM checkouts WHERE home=? ORDER BY computer")
          .all(home),
      ),
    saveCheckout({
      home,
      computer,
      root,
      workspaceId,
    }: Omit<Checkout, "runs">) {
      raiseFormat(db, computers);
      db.prepare(
        `INSERT INTO checkouts VALUES (?,?,?,?,0) ON CONFLICT DO UPDATE
         SET root=excluded.root, workspaceId=excluded.workspaceId`,
      ).run(home, computer, root, workspaceId);
    },
    // Without a computer, the project runs in its first folder.
    runOn(home: string, computer?: ComputerId) {
      transaction(db, () => {
        db.prepare("UPDATE checkouts SET runs=0 WHERE home=?").run(home);
        if (!computer) return;
        const { changes } = db
          .prepare("UPDATE checkouts SET runs=1 WHERE home=? AND computer=?")
          .run(home, computer);
        if (!changes) throw Error("The project is not on this computer.");
      });
    },
  };
}
