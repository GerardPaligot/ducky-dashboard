import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { clearing, type Clearing } from "../../shared/schema/cleared.ts";

// The agents that no longer ask for the owner. Stored, because the pull request
// that links an agent to its task leaves the lists once it is merged.
export function openCleared(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS cleared (
      agentId TEXT PRIMARY KEY, at TEXT NOT NULL, reason TEXT
    ) STRICT;
  `);
  // Only newer work replaces a decision, so two refreshes at once agree.
  const save = db.prepare(
    `INSERT INTO cleared VALUES (?,?,?) ON CONFLICT(agentId) DO UPDATE
    SET at=excluded.at, reason=excluded.reason WHERE excluded.at > at`,
  );
  const every = db.kept(
    "SELECT *, agentId AS id FROM cleared",
    createRows(clearing),
  );
  return {
    clear(found: Clearing[]) {
      for (const { agentId, at, reason } of found)
        save.run(agentId, at, reason);
    },
    showAgain(agentId: string) {
      db.prepare("UPDATE cleared SET at=?, reason=NULL WHERE agentId=?").run(
        new Date().toISOString(),
        agentId,
      );
    },
    list: (): Clearing[] => every(),
    close: () => db.close(),
  };
}
