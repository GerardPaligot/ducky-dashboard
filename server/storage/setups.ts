import { type DatabaseSync } from "node:sqlite";
import { mergingOf } from "../../shared/final.ts";
import { limitsOf } from "../../shared/limits.ts";
import { stable } from "../../shared/team.ts";
import { type SetupPlaces } from "../setup/setting.ts";
import { setApprover, setGuarded } from "./checks.ts";
import { openDatabase, type At } from "./database.ts";
import { saveLimit } from "./limits.ts";
import { writePlaces } from "./team.ts";
import { transaction } from "./transaction.ts";
import { setRefining, setStacking } from "./workflows.ts";

// How long a code can ask if its file was applied.
const keptTime = 2 * 24 * 3_600_000;

type Change = {
  id: string;
  sourceId: string;
  before: SetupPlaces;
  after: SetupPlaces;
};

// What only this project has, and no team gives.
function writeOwn(db: DatabaseSync, { after, before, sourceId }: Change) {
  const [was, is] = [before, after].map(({ limits, workflows }) => ({
    guarded: mergingOf(workflows.merging, sourceId).guarded,
    approving: workflows.approving.find((a) => a.sourceId === sourceId),
    stacks: !!workflows.stacking?.some((s) => s.sourceId === sourceId),
    refines: !workflows.refining?.some((r) => r.sourceId === sourceId),
    running: limitsOf(limits, sourceId).running,
  }));
  if (stable(was.guarded) !== stable(is.guarded))
    setGuarded(db, sourceId, is.guarded);
  if (is.approving && stable(was.approving) !== stable(is.approving))
    setApprover(db, is.approving);
  if (was.stacks !== is.stacks) setStacking(db, sourceId, is.stacks);
  if (was.refines !== is.refines) setRefining(db, sourceId, is.refines);
  if (was.running !== is.running)
    saveLimit(db, {
      ...{ type: "project", sourceId, running: is.running ?? "same" },
    });
}

// Which setup files were applied, for a code whose answer was lost. In a table of its own,
// because an older release ignores it.
export function openSetups(path: At) {
  const db = openDatabase(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS setups (id TEXT PRIMARY KEY, at TEXT NOT NULL) STRICT",
  );
  return {
    // All of it, or nothing.
    apply(change: Change) {
      const now = Date.now();
      transaction(db, () => {
        writePlaces(db, change.before, change.after);
        writeOwn(db, change);
        db.prepare("DELETE FROM setups WHERE at < ?").run(
          new Date(now - keptTime).toISOString(),
        );
        db.prepare("INSERT INTO setups VALUES (?,?)").run(
          change.id,
          new Date(now).toISOString(),
        );
      });
    },
    has: (id: string) =>
      !!db.prepare("SELECT 1 FROM setups WHERE id=?").get(id),
    close: () => db.close(),
  };
}
