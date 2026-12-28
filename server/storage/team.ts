import { DatabaseSync } from "node:sqlite";
import { teamId } from "../../shared/schema/team.ts";
import { type Copy } from "../../shared/team.ts";
import { saveBot } from "./bots.ts";
import { setMerger } from "./checks.ts";
import { saveLimit } from "./limits.ts";
import { saveRule, saveWorkflow } from "./workflows.ts";

// Copies bots and their workflow between My team and a project. The other stores own the
// tables, and only one connection can write to all of them in one transaction.
export function openTeam(path: string) {
  const db = new DatabaseSync(path);
  return {
    // `withCopy` in `shared/team.ts` says what every place then holds.
    save(sourceId: string, { bots, whole }: Copy) {
      db.exec("BEGIN IMMEDIATE");
      try {
        // No agent ever had the old ones, so nothing needs their names any more.
        if (sourceId === teamId)
          db.prepare("DELETE FROM bots WHERE record ->> '$.sourceId' = ?").run(
            sourceId,
          );
        for (const bot of bots) saveBot(db, bot);
        if (whole) {
          const { reviewers, rules, workflow } = whole;
          db.prepare(
            "DELETE FROM reviewRules WHERE record ->> '$.sourceId' = ?",
          ).run(sourceId);
          saveWorkflow(db, workflow);
          for (const rule of rules) saveRule(db, rule);
          saveLimit(db, { type: "reviewers", sourceId, reviewers });
          // A project whose bots were deleted can still let Ducky merge. The copied final
          // check would then do it, and nobody chose that.
          setMerger(db, sourceId, "you");
          // Nor who answers its blocked agents, which is the owner without a choice.
          db.prepare("DELETE FROM answering WHERE sourceId=?").run(sourceId);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => db.close(),
  };
}
