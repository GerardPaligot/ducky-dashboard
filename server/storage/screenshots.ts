import { basename } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { screenshots } from "../../shared/schema/screenshots.ts";
import { type Image } from "../images.ts";
import { type VideoFacts } from "../videos.ts";
import { transaction } from "./transaction.ts";

// The images of each pull request. They are in a file of their own, because the main
// database is copied each day and before each release.
const fileFor = (dbPath: string) =>
  dbPath.replace(/(\.sqlite)?$/, "-screenshots.sqlite");

const stored = z.object({
  // The launch that took them, and what its files were.
  requestId: z.string(),
  version: z.string(),
  record: z
    .string()
    .transform((text) => JSON.parse(text))
    .pipe(screenshots),
});

export type Stored = z.infer<typeof stored>;

// Undefined for a record of another version of Ducky. Its test can be read again.
function readStored(row: unknown): Stored | undefined {
  try {
    return stored.parse(row);
  } catch {
    return;
  }
}

export type Kept = Pick<Image, "type"> & { content: Buffer };

export type KeptVideo = Pick<VideoFacts, "type"> & { content: Buffer };

const videoContent = z.object({
  type: z.enum(["video/mp4", "video/webm"]),
  content: z.instanceof(Uint8Array).transform((bytes) => Buffer.from(bytes)),
  url: z.string(),
});

// The IDs of the images and of the video that a record shows.
const shownIn = ({ pairs, video }: Stored["record"]) =>
  [...pairs.flatMap((p) => [p.before, p.after]), video].flatMap(
    (one) => one?.src.split("/").at(-1) ?? [],
  );

const content = z.object({
  type: z.enum(["image/png", "image/jpeg"]),
  content: z.instanceof(Uint8Array).transform((bytes) => Buffer.from(bytes)),
  url: z.string(),
});

function open(path: string) {
  const db = new DatabaseSync(path);
  try {
    prepare(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Ducky must also start with a file that is damaged. The images are then only in memory.
function openOrDoWithout(path: string): { db: DatabaseSync; problem?: string } {
  try {
    return { db: open(path) };
  } catch {
    return {
      db: open(":memory:"),
      problem: `Ducky cannot open ${basename(path)}, so images of earlier tests are missing. Move this file away, then restart Ducky.`,
    };
  }
}

const prepare = (db: DatabaseSync) =>
  // The file gets smaller when images go. It only works before the first table.
  db.exec(`
    PRAGMA auto_vacuum = FULL;
    CREATE TABLE IF NOT EXISTS screenshots (
      url TEXT PRIMARY KEY, requestId TEXT NOT NULL, version TEXT NOT NULL,
      record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS images (
      id TEXT PRIMARY KEY, url TEXT NOT NULL, type TEXT NOT NULL,
      content BLOB NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS imagesOf ON images (url);
    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY, url TEXT NOT NULL, type TEXT NOT NULL,
      content BLOB NOT NULL
    ) STRICT;
    -- An older release removes only the images.
    DELETE FROM videos WHERE url NOT IN (SELECT url FROM screenshots);
  `);

export function openScreenshots(dbPath?: string) {
  const { db, problem } = openOrDoWithout(
    dbPath ? fileFor(dbPath) : ":memory:",
  );
  function clear(url: string) {
    db.prepare("DELETE FROM images WHERE url=?").run(url);
    db.prepare("DELETE FROM videos WHERE url=?").run(url);
    db.prepare("DELETE FROM screenshots WHERE url=?").run(url);
  }
  return {
    // Why the images are not stored, for the owner.
    problem,
    all: (): Stored[] =>
      db
        .prepare("SELECT * FROM screenshots ORDER BY url")
        .all()
        .flatMap((row) => readStored(row) ?? []),
    of: (url: string): Stored | undefined =>
      readStored(
        db
          .prepare("SELECT * FROM screenshots WHERE url=?")
          .get(url.toLowerCase()),
      ),
    // Takes the place of the earlier ones, except those that the record still shows.
    save(
      { requestId, version, record }: Stored,
      images: Map<string, Kept> = new Map(),
      videos: Map<string, KeptVideo> = new Map(),
    ) {
      const url = record.url.toLowerCase();
      const kept = JSON.stringify(shownIn(record));
      transaction(db, () => {
        for (const table of ["images", "videos"])
          db.prepare(
            `DELETE FROM ${table} WHERE url=? AND id NOT IN (SELECT value FROM json_each(?))`,
          ).run(url, kept);
        db.prepare("INSERT OR REPLACE INTO screenshots VALUES (?,?,?,?)").run(
          ...[url, requestId, version, JSON.stringify(record)],
        );
        for (const [id, { type, content }] of videos)
          db.prepare("INSERT INTO videos VALUES (?,?,?,?)").run(
            ...([id, url, type, content] as const),
          );
        for (const [id, { type, content }] of images)
          db.prepare("INSERT INTO images VALUES (?,?,?,?)").run(
            ...([id, url, type, content] as const),
          );
      });
    },
    // Keeps the images.
    update({ requestId, version, record }: Stored) {
      db.prepare(
        "UPDATE screenshots SET requestId=?, version=?, record=? WHERE url=?",
      ).run(
        ...[requestId, version, JSON.stringify(record)],
        record.url.toLowerCase(),
      );
    },
    // With the pull request that it is about, in lower case.
    image(id: string): (Kept & { url: string }) | undefined {
      const row = db
        .prepare("SELECT type, content, url FROM images WHERE id=?")
        .get(id);
      return row && content.parse(row);
    },
    video(id: string): (KeptVideo & { url: string }) | undefined {
      const row = db
        .prepare("SELECT type, content, url FROM videos WHERE id=?")
        .get(id);
      return row && videoContent.parse(row);
    },
    // The work got its pull request. A group that is there already and newer stays.
    move(from: string, to: string) {
      const known = this.of(from);
      if (!known) return;
      const there = this.of(to);
      const [old, url] = [from.toLowerCase(), to.toLowerCase()];
      transaction(db, () => {
        if (
          there &&
          Date.parse(there.record.takenAt) >= Date.parse(known.record.takenAt)
        )
          return clear(old);
        clear(url);
        for (const table of ["images", "videos"])
          db.prepare(`UPDATE ${table} SET url=? WHERE url=?`).run(url, old);
        db.prepare("UPDATE screenshots SET url=?, record=? WHERE url=?").run(
          ...[url, JSON.stringify({ ...known.record, url: to }), old],
        );
      });
    },
    remove: (url: string) => transaction(db, () => clear(url.toLowerCase())),
    close: () => db.close(),
  };
}
