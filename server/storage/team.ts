import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { relinked } from "../../shared/follow.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { following, type Following } from "../../shared/schema/team.ts";
import { stable, type Places } from "../../shared/team.ts";
import { saveBot } from "./bots.ts";
import { setMerger } from "./checks.ts";
import { saveLimit } from "./limits.ts";
import { transaction } from "./transaction.ts";
import { savePlace, saveRule, saveWorkflow } from "./workflows.ts";

// What to write, and what is gone.
function changes<T>(was: T[] = [], is: T[] = [], keyOf: (one: T) => string) {
  const before = new Map(was.map((one) => [keyOf(one), stable(one)]));
  const after = new Set(is.map(keyOf));
  return {
    saved: is.filter((one) => before.get(keyOf(one)) !== stable(one)),
    gone: [...before.keys()].filter((key) => !after.has(key)),
  };
}

const placeOf = ({ sourceId }: { sourceId: string }) => sourceId;

// Which checkouts follow My team, and one transaction for a change of all of them. The
// other stores own their tables, and only one connection can write to all of them at once.
export function openTeam(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    -- In a table of its own, because an older release cannot read a bot or a workflow with
    -- another field.
    CREATE TABLE IF NOT EXISTS follows (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const stop = (sourceId: string) =>
    void db.prepare("DELETE FROM follows WHERE sourceId=?").run(sourceId);
  const list = (): Following[] =>
    db
      .prepare("SELECT record FROM follows ORDER BY rowid")
      .all()
      .map((row) => following.parse(JSON.parse(z.string().parse(row.record))));
  const write = (link: Following) =>
    void db
      .prepare(
        "INSERT INTO follows VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET record=excluded.record",
      )
      .run(link.sourceId, JSON.stringify(link));
  return {
    follows: list,
    stop,
    // Finds the bots of My team again after an older release. It changes no bot.
    relink(bots: Bot[]) {
      const links = list();
      changes(links, relinked(links, bots), placeOf).saved.forEach(write);
    },
    // Writes only what differs, so that a row that nobody changed stays as it is.
    save(before: Places, after: Places) {
      const [was, is] = [before.workflows, after.workflows];
      const bots = changes(before.bots, after.bots, (b) => b.id);
      const workflows = changes(was?.saved, is?.saved, placeOf);
      const rules = changes(was?.rules, is?.rules, (r) => r.botId);
      const places = changes(was?.places, is?.places, placeOf);
      const limits = changes(
        before.limits?.projects,
        after.limits?.projects,
        placeOf,
      );
      const merging = changes(was?.merging, is?.merging, placeOf);
      const answering = changes(was?.answering, is?.answering, placeOf);
      const approving = changes(was?.approving, is?.approving, placeOf);
      const follows = changes(before.follows, after.follows, placeOf);
      transaction(db, () => {
        // Only a new My team does it. A project keeps the row for the names of its agents.
        for (const id of bots.gone)
          db.prepare("DELETE FROM bots WHERE id=?").run(id);
        for (const bot of bots.saved) saveBot(db, bot);
        for (const workflow of workflows.saved) saveWorkflow(db, workflow);
        for (const id of rules.gone)
          db.prepare("DELETE FROM reviewRules WHERE botId=?").run(id);
        for (const rule of rules.saved) saveRule(db, rule);
        for (const place of places.saved) savePlace(db, place);
        for (const { reviewers, sourceId } of limits.saved)
          saveLimit(db, { type: "reviewers", sourceId, reviewers });
        for (const { by, sourceId } of merging.saved)
          setMerger(db, sourceId, by);
        // Without a row, the owner answers.
        for (const sourceId of answering.gone)
          db.prepare("DELETE FROM answering WHERE sourceId=?").run(sourceId);
        // Without a row, it follows the bots of the project.
        for (const sourceId of approving.gone)
          db.prepare("DELETE FROM approving WHERE sourceId=?").run(sourceId);
        for (const sourceId of follows.gone) stop(sourceId);
        follows.saved.forEach(write);
      });
    },
    close: () => db.close(),
  };
}
