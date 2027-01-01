import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { choiceOf, letsChief } from "../../shared/blocked.ts";
import { relinked } from "../../shared/follow.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  following,
  team,
  teamId,
  type Following,
  type NamedTeam,
} from "../../shared/schema/team.ts";
import { stable, type Places } from "../../shared/team.ts";
import { freeName } from "../../shared/bot-names.ts";
import { saveBot } from "./bots.ts";
import {
  listAnswering,
  setAnswerer,
  setFirstAnswerer,
  setMerger,
} from "./checks.ts";
import { removeHarness, saveHarness } from "./harnesses.ts";
import { saveLimit } from "./limits.ts";
import { has } from "./starts-rows.ts";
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

// The two tables of what follows. An older release reads only `follows`, and takes each
// record there for one of the first team.
const tables = ["follows", "teamFollows"] as const;

const tableOf = ({ team }: Following) =>
  team === teamId ? tables[0] : tables[1];

const saveTeam = (db: DatabaseSync, value: NamedTeam) =>
  void db
    .prepare(
      "INSERT INTO teams VALUES (?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
    )
    .run(value.id, JSON.stringify(value));

// The teams, which checkouts follow them, and one transaction for a change of all of them. The
// other stores own their tables, and only one connection can write to all of them at once.
export function openTeam(path: At) {
  const db = openDatabase(path);
  const keptTeams = db.kept(
    "SELECT id, record FROM teams ORDER BY rowid",
    createRows(team),
  );
  const toFollows = createRows(following);
  const keptFollows = tables.map((table) =>
    db.kept(
      `SELECT sourceId AS id, record FROM ${table} ORDER BY rowid`,
      toFollows,
    ),
  );
  const followed = tables.map((table) =>
    db.kept(
      `SELECT sourceId AS id, record FROM ${table} WHERE sourceId=?`,
      toFollows,
    ),
  );
  db.exec(`
    -- In a table of its own, because an older release cannot read a bot or a workflow with
    -- another field.
    CREATE TABLE IF NOT EXISTS follows (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    -- Those of the other teams. A change of the first team in an older release would give
    -- them its bots, if it saw them.
    CREATE TABLE IF NOT EXISTS teamFollows (
      sourceId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const stop = (sourceId: string) => {
    for (const table of tables)
      db.prepare(`DELETE FROM ${table} WHERE sourceId=?`).run(sourceId);
  };
  const list = (): Following[] => keptFollows.flatMap((l) => l());
  const teams = (): NamedTeam[] => keptTeams();
  const write = (link: Following) => {
    const table = tableOf(link);
    for (const other of tables)
      if (other !== table)
        db.prepare(`DELETE FROM ${other} WHERE sourceId=?`).run(link.sourceId);
    db.prepare(
      `INSERT INTO ${table} VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET record=excluded.record`,
    ).run(link.sourceId, JSON.stringify(link));
  };

  // The first team, in a database from before the others or after an older release made it
  // again. One that the owner deleted stays away.
  function addFirst(isNew: boolean) {
    const known = teams();
    if (known.some((t) => t.id === teamId)) return;
    const isUsed =
      has(db, "bots") &&
      !!db
        .prepare(
          "SELECT 1 FROM bots WHERE record ->> '$.sourceId' = ? AND record ->> '$.deleted' IS NULL",
        )
        .get(teamId);
    if (isNew || isUsed || db.prepare("SELECT 1 FROM follows").get())
      saveTeam(db, {
        id: teamId,
        name: freeName(
          "My team",
          known.map((t) => t.name),
        ),
      });
  }

  // Every project in Ducky says who answers its blocked agents, unless it does as the first
  // team. Until there were several teams, that one also spoke for those that follow nothing.
  function addAnswerers() {
    // A store that is opened alone in a test has a database of its own.
    if (!has(db, "selection") || !has(db, "answering")) return;
    const ofFirst = choiceOf(listAnswering(db), teamId);
    for (const row of db
      .prepare(
        `SELECT id, id IN (SELECT sourceId FROM teamFollows) AS other FROM selection
          WHERE id NOT IN (SELECT sourceId FROM answering)
          AND id NOT IN (SELECT sourceId FROM follows) ORDER BY id`,
      )
      .all()) {
      const sourceId = z.string().parse(row.id);
      if (letsChief(ofFirst) && !row.other) setAnswerer(db, sourceId, ofFirst);
      else setFirstAnswerer(db, sourceId);
    }
  }

  return {
    follows: list,
    // Only this checkout, for what runs often.
    followsOf: (sourceId: string): Following[] =>
      followed.flatMap((of) => of(sourceId)),
    stop,
    teams,
    // Once at each start, before `relink`: what the update to several teams needs, and what an
    // older release left. The second time, it changes nothing.
    repair() {
      transaction(db, () => {
        const isNew = !has(db, "teams");
        db.exec(
          "CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT",
        );
        addFirst(isNew);
        // An older release wrote the other row later.
        db.exec(
          "DELETE FROM teamFollows WHERE sourceId IN (SELECT sourceId FROM follows)",
        );
        db.exec(
          "DELETE FROM teamFollows WHERE record ->> '$.team' NOT IN (SELECT id FROM teams)",
        );
        if (has(db, "selection"))
          db.exec(
            "DELETE FROM teamFollows WHERE sourceId NOT IN (SELECT id FROM selection)",
          );
        addAnswerers();
      });
    },
    // Finds the bots of a team again after an older release. It changes no bot.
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
      const harnesses = changes(
        before.harnesses,
        after.harnesses,
        (h) => h.place,
      );
      const named = changes(before.teams, after.teams, (t) => t.id);
      transaction(db, () => {
        // Only a team does it. A project keeps the row for the names of its agents.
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
        // Without a row, it does as the first team. Or this is a team that is gone.
        for (const sourceId of answering.gone)
          setAnswerer(db, sourceId, "team");
        for (const { by, first, sourceId } of answering.saved)
          if (first) {
            // It comes in the place of a choice that ends. One that stays is not here.
            setAnswerer(db, sourceId, "team");
            setFirstAnswerer(db, sourceId);
          } else setAnswerer(db, sourceId, by);
        // Without a row, it follows the bots of the project.
        for (const sourceId of approving.gone)
          db.prepare("DELETE FROM approving WHERE sourceId=?").run(sourceId);
        for (const sourceId of follows.gone) stop(sourceId);
        follows.saved.forEach(write);
        for (const place of harnesses.gone) removeHarness(db, place);
        for (const one of harnesses.saved) saveHarness(db, one);
        named.saved.forEach((one) => saveTeam(db, one));
        // What a team that is gone had.
        for (const [table, ids] of [
          ["workflows", workflows.gone],
          ["reviewPlaces", places.gone],
          ["projectLimits", limits.gone],
          ["keptNames", named.gone],
        ] as const)
          for (const id of ids)
            db.prepare(`DELETE FROM ${table} WHERE sourceId=?`).run(id);
        if (has(db, "teamLessons"))
          for (const id of named.gone)
            db.prepare("DELETE FROM teamLessons WHERE team=?").run(id);
        for (const id of named.gone)
          db.prepare("DELETE FROM teams WHERE id=?").run(id);
      });
    },
    close: () => db.close(),
  };
}
