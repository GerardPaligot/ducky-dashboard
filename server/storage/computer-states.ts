import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { type ComputerId } from "../../shared/places.ts";

// What each other computer said last, only for the pages. Nothing is decided from it.
export function openComputerStates(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS computerStates (
      computer TEXT PRIMARY KEY, at TEXT NOT NULL, inventory TEXT NOT NULL
    ) STRICT;
  `);
  const one = db.kept(
    "SELECT at, inventory FROM computerStates WHERE computer=?",
    (rows) =>
      rows.map((row) => ({
        at: z.string().parse(row.at),
        inventory: JSON.parse(z.string().parse(row.inventory)) as unknown,
      })),
  );
  return {
    get(computer: ComputerId): { at: string; inventory: unknown } | undefined {
      return one(computer)[0];
    },
    save(computer: ComputerId, at: string, inventory: unknown) {
      db.prepare("INSERT OR REPLACE INTO computerStates VALUES (?,?,?)").run(
        computer,
        at,
        JSON.stringify(inventory),
      );
    },
    close: () => db.close(),
  };
}

export type ComputerStates = ReturnType<typeof openComputerStates>;
