import { openDatabase, type At } from "./database.ts";
import {
  orchestratorId,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";

// The agent tools that answered at least once. When the command of one of them is not
// found, it may be updating. Any other was never installed.
export function openTools(path: At) {
  const db = openDatabase(path);
  db.exec("CREATE TABLE IF NOT EXISTS tools (id TEXT PRIMARY KEY) STRICT;");
  const save = db.prepare("INSERT OR IGNORE INTO tools VALUES (?)");
  const used = new Set(
    db
      .prepare("SELECT id FROM tools")
      .all()
      .map((row) => orchestratorId.parse(row.id)),
  );
  return {
    used: (id: OrchestratorId) => used.has(id),
    use(id: OrchestratorId) {
      if (used.has(id)) return;
      save.run(id);
      used.add(id);
    },
    close: () => db.close(),
  };
}

export type Tools = ReturnType<typeof openTools>;
