import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  configuration,
  type Configuration,
  type ConfigurationKey,
} from "../../shared/schema/configurations.ts";

// How the owner starts agents in each project.
export function openConfigurations(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS configurations (
      sourceId TEXT NOT NULL, side TEXT NOT NULL, profile TEXT NOT NULL,
      settings TEXT NOT NULL,
      PRIMARY KEY (sourceId, side, profile)
    ) STRICT;
  `);
  return {
    list: (): Configuration[] =>
      db
        .prepare("SELECT * FROM configurations ORDER BY rowid")
        .all()
        .map((row) =>
          configuration.parse({
            ...row,
            settings: JSON.parse(z.string().parse(row.settings)),
          }),
        ),
    save({ sourceId, side, profile, settings }: Configuration) {
      db.prepare("INSERT OR REPLACE INTO configurations VALUES (?,?,?,?)").run(
        sourceId,
        side,
        profile,
        JSON.stringify(settings),
      );
    },
    remove({ sourceId, side, profile }: ConfigurationKey) {
      db.prepare(
        "DELETE FROM configurations WHERE sourceId=? AND side=? AND profile=?",
      ).run(sourceId, side, profile);
    },
    close: () => db.close(),
  };
}
