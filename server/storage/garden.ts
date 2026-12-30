import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  gardenCleanup,
  gardenLook,
  type GardenCleanup,
  type GardenLook,
} from "../../shared/schema/garden.ts";
import { type ProposalState } from "../../shared/schema/proposals.ts";
import { recordOf, recordsIn } from "./records.ts";
import { transaction } from "./transaction.ts";

const startsRow = z.object({ projectId: z.string(), after: z.number() });

// What the Gardener found. An older release ignores these tables, and then nobody looks.
export function openGarden(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS gardenLooks (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS gardenCleanups (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS gardenStarts (
      projectId TEXT PRIMARY KEY, "after" INTEGER NOT NULL
    ) STRICT;
  `);
  const looks = recordsIn<GardenLook>(db, "gardenLooks", gardenLook);
  const cleanups = recordsIn<GardenCleanup>(
    db,
    "gardenCleanups",
    gardenCleanup,
  );
  // Changes nothing when it is not in one of these states any more. Nothing waits between
  // the read and the write.
  const changeIn =
    <T extends { id: string; state: ProposalState }>(table: {
      get: (id: string) => T | undefined;
      save: (value: T) => void;
    }) =>
    (
      id: string,
      from: ProposalState["kind"][],
      value: Partial<Omit<T, "id">>,
    ): boolean => {
      const known = table.get(id);
      if (!known || !from.includes(known.state.kind)) return false;
      table.save({ ...known, ...value });
      return true;
    };
  const changeLook = changeIn(looks);
  return {
    looks: { ...looks, change: changeLook },
    cleanups: {
      ...cleanups,
      change: changeIn(cleanups),
      // Those of the last look that had an answer. Each overview asks, so nothing else is
      // parsed.
      latest: (projectId: string): GardenCleanup[] =>
        db
          .prepare(
            `SELECT record FROM gardenCleanups
              WHERE projectId=?1 AND record ->> '$.look' = (
                SELECT id FROM gardenLooks
                WHERE projectId=?1 AND record ->> '$.read' IS NOT NULL
                ORDER BY rowid DESC LIMIT 1)
              ORDER BY rowid DESC`,
          )
          .all(projectId)
          .map((row) => gardenCleanup.parse(recordOf(row))),
    },
    // The answer of a look with its cleanups, all of them or none. One that comes back
    // keeps its ID.
    take(
      look: string,
      value: Partial<Omit<GardenLook, "id">>,
      found: GardenCleanup[],
    ) {
      let took = false;
      transaction(db, () => {
        took = changeLook(look, ["working"], value);
        if (!took) return;
        for (const cleanup of found) {
          cleanups.remove(cleanup.id);
          cleanups.add(cleanup);
        }
      });
      return took;
    },
    // After how many merged pull requests a look starts by itself, for each project.
    starts: () =>
      db
        .prepare('SELECT projectId, "after" FROM gardenStarts ORDER BY rowid')
        .all()
        .map((row) => startsRow.parse(row)),
    setStarts: (projectId: string, after: number | null) =>
      void (after === null
        ? db
            .prepare("DELETE FROM gardenStarts WHERE projectId=?")
            .run(projectId)
        : db
            .prepare("INSERT OR REPLACE INTO gardenStarts VALUES (?,?)")
            .run(projectId, after)),
    close: () => db.close(),
  };
}

export type Garden = ReturnType<typeof openGarden>;
