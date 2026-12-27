import { basename } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { screenshots } from "../../shared/schema/screenshots.ts";
import { type Image } from "../images.ts";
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
  `);

export function openScreenshots(dbPath?: string) {
  const { db, problem } = openOrDoWithout(
    dbPath ? fileFor(dbPath) : ":memory:",
  );
  function clear(url: string) {
    db.prepare("DELETE FROM images WHERE url=?").run(url);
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
    // Takes the place of the earlier ones of the pull request.
    save(
      { requestId, version, record }: Stored,
      images: Map<string, Kept> = new Map(),
    ) {
      const url = record.url.toLowerCase();
      transaction(db, () => {
        clear(url);
        db.prepare("INSERT INTO screenshots VALUES (?,?,?,?)").run(
          ...[url, requestId, version, JSON.stringify(record)],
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
    remove: (url: string) => transaction(db, () => clear(url.toLowerCase())),
    close: () => db.close(),
  };
}
