import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { deletedBot, keptBots, namesake, withBots } from "../../shared/bots.ts";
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
import { raiseFormat, withKinds } from "./format.ts";
import { giveKinds } from "./kinds.ts";

export function saveBot(db: DatabaseSync, value: Bot) {
  // An older release cannot list any bot once one has a kind.
  raiseFormat(db, withKinds.format);
  db.prepare(
    "INSERT INTO bots VALUES (?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
  ).run(value.id, JSON.stringify(value));
}

// The bots of each project, and what a new one starts with.
export function openBots(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS bots (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS botSuggestions (
      sourceId TEXT NOT NULL, job TEXT NOT NULL, side TEXT NOT NULL,
      settings TEXT NOT NULL,
      PRIMARY KEY (sourceId, job, side)
    ) STRICT;
  `);
  function transaction(write: () => void) {
    db.exec("BEGIN IMMEDIATE");
    try {
      write();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  adoptConfigurations(db, path, transaction);
  giveKinds(db, path, transaction);
  const list = (): Bot[] =>
    db
      .prepare("SELECT record FROM bots ORDER BY rowid")
      .all()
      .map((row) => bot.parse(JSON.parse(z.string().parse(row.record))));
  const write = (value: Bot) => saveBot(db, value);
  return {
    list,
    // The second side was for a comparison. Its rows stay for an older version.
    suggestions: (): Suggestion[] =>
      db
        .prepare(
          "SELECT sourceId,job AS use,settings FROM botSuggestions WHERE side='first' ORDER BY rowid",
        )
        .all()
        .map((row) =>
          suggestion.parse({
            ...row,
            settings: JSON.parse(z.string().parse(row.settings)),
          }),
        ),
    // Saves all of them or none. Returns the first that it cannot save, and why.
    save(saved: Bot[]): { bot: Bot; reason: "gone" | "name" } | undefined {
      const known = list();
      const next = withBots(known, saved);
      for (const value of saved) {
        const old = known.find((b) => b.id === value.id);
        if (old && (old.deleted || old.sourceId !== value.sourceId))
          return { bot: value, reason: "gone" };
        if (namesake(next, value)) return { bot: value, reason: "name" };
      }
      transaction(() =>
        next.filter((b) => saved.some((s) => s.id === b.id)).forEach(write),
      );
    },
    // The owner looked at these after the update that gave each one a kind.
    keep(request: Pick<KeepRequest, "ids" | "question">) {
      transaction(() => keptBots(list(), request).forEach(write));
    },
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
function adoptConfigurations(
  db: DatabaseSync,
  path: string,
  transaction: (write: () => void) => void,
) {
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
  transaction(() => {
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
        if (!withKinds.uses.includes(id)) add.run(sourceId, id, side, settings);
    for (const { sourceId, side, profile, settings } of rows)
      if (profile !== "all") add.run(sourceId, profile, side, settings);
    db.exec("DROP TABLE configurations");
  });
}
