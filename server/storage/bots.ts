import { createRows } from "./parsed.ts";
import { createParsed } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { existsSync } from "node:fs";
import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { withRenames, type Rename } from "../../shared/bot-names.ts";
import { deletedBot, keptBots, withBots } from "../../shared/bots.ts";
import { taskWriters } from "../../shared/launch.ts";
import {
  bot,
  suggestion,
  type Bot,
  type KeepRequest,
  type Suggestion,
} from "../../shared/schema/bots.ts";
import { profiles } from "../../shared/schema/profiles.ts";
import { copyDatabase } from "./backups.ts";
import { knowsUse, raiseForBot, withKinds } from "./format.ts";
import { giveKinds } from "./kinds.ts";
import { transaction } from "./transaction.ts";

export function saveBot(db: DatabaseSync, value: Bot) {
  // An older release cannot list any bot once one has a kind.
  raiseForBot(db, value);
  db.prepare(
    "INSERT INTO bots VALUES (?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
  ).run(value.id, JSON.stringify(value));
}

// The bots of each project, and what a new one starts with.
export function openBots(path: At) {
  const db = openDatabase(path);
  const toKept = createParsed(bot);
  const keptList = db.kept(
    "SELECT id, record FROM bots ORDER BY rowid",
    (rows) => rows.map((row) => toKept(row.id, row.record)),
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS bots (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS botSuggestions (
      sourceId TEXT NOT NULL, job TEXT NOT NULL, side TEXT NOT NULL,
      settings TEXT NOT NULL,
      PRIMARY KEY (sourceId, job, side)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS keptNames (sourceId TEXT PRIMARY KEY) STRICT;
  `);
  const suggested = db.kept(
    "SELECT json_array(sourceId, job) AS id,sourceId,job AS use,settings FROM botSuggestions WHERE side='first' ORDER BY rowid",
    createRows(
      z
        .looseObject({ settings: z.string() })
        .transform(({ id: _, ...row }) =>
          suggestion.parse({ ...row, settings: JSON.parse(row.settings) }),
        ),
    ),
  );
  const named = db.kept(
    "SELECT sourceId FROM keptNames ORDER BY rowid",
    (rows) => rows.map((row) => z.string().parse(row.sourceId)),
  );
  adoptConfigurations(db, db.file);
  giveKinds(db, db.file);
  const list = (): Bot[] => keptList();
  const write = (value: Bot) => saveBot(db, value);
  return {
    list,
    // The second side was for a comparison. Its rows stay for an older version.
    suggestions: (): Suggestion[] => suggested(),
    // Saves all of them or none.
    save(saved: Bot[]) {
      transaction(db, () =>
        withBots(list(), saved)
          .filter((b) => saved.some((s) => s.id === b.id))
          .forEach(write),
      );
    },
    // The owner looked at these after the update that gave each one a kind.
    keep(request: Pick<KeepRequest, "ids" | "question">) {
      transaction(db, () => keptBots(list(), request).forEach(write));
    },
    // Saves all of them or none.
    rename(names: Rename[]) {
      transaction(db, () =>
        withRenames(list(), names)
          .filter((b) => names.some((n) => n.id === b.id))
          .forEach(write),
      );
    },
    // The owner keeps the earlier names in this place.
    keepNames(sourceId: string) {
      db.prepare("INSERT OR IGNORE INTO keptNames VALUES (?)").run(sourceId);
    },
    keptNames: () => named(),
    remove(id: string) {
      const known = list().find((b) => b.id === id);
      if (known) write(deletedBot(known));
    },
    close: () => db.close(),
  };
}

export type Bots = ReturnType<typeof openBots>;

// Older versions saved how to start each profile of a project. "all" was for those
// that had no choices of their own.
function adoptConfigurations(db: DatabaseSync, path: string) {
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_master WHERE name = 'configurations'")
      .get()
  )
    return;
  const text = z.string();
  const rows = z
    .array(
      z.object({
        sourceId: text,
        side: z.enum(["first", "second"]),
        profile: text,
        settings: text,
      }),
    )
    .parse(db.prepare("SELECT * FROM configurations ORDER BY rowid").all());
  const copy = path + ".before-bots";
  if (rows.length && path !== ":memory:" && !existsSync(copy))
    copyDatabase(db, copy);
  transaction(db, () => {
    const add = db.prepare(
      "INSERT OR REPLACE INTO botSuggestions VALUES (?,?,?,?)",
    );
    // Their own choices are written last, over those for all.
    for (const { sourceId, side, settings } of rows.filter(
      (r) => r.profile === "all",
    ))
      // Only a comparison had a second side.
      for (const { id } of side === "first" ? profiles : taskWriters)
        // An older release may still read them.
        if (knowsUse(withKinds - 1, id)) add.run(sourceId, id, side, settings);
    for (const { sourceId, side, profile, settings } of rows)
      if (profile !== "all") add.run(sourceId, profile, side, settings);
    db.exec("DROP TABLE configurations");
  });
}
