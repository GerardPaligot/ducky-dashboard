import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type ComputerId } from "../../shared/places.ts";

// What each other computer said last, only for the pages. Nothing is decided from it.
export function openComputerStates(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS computerStates (
      computer TEXT PRIMARY KEY, at TEXT NOT NULL, inventory TEXT NOT NULL
    ) STRICT;
  `);
  return {
    get(computer: ComputerId): { at: string; inventory: unknown } | undefined {
      const row = db
        .prepare("SELECT at, inventory FROM computerStates WHERE computer=?")
        .get(computer);
      return (
        row && {
          at: z.string().parse(row.at),
          inventory: JSON.parse(z.string().parse(row.inventory)),
        }
      );
    },
    save(computer: ComputerId, at: string, inventory: unknown) {
      db.prepare("INSERT OR REPLACE INTO computerStates VALUES (?,?,?)").run(
        computer,
        at,
        JSON.stringify(inventory),
      );
    },
    remove(computer: ComputerId) {
      db.prepare("DELETE FROM computerStates WHERE computer=?").run(computer);
    },
    close: () => db.close(),
  };
}

export type ComputerStates = ReturnType<typeof openComputerStates>;
