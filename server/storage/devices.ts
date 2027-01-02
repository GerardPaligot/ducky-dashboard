import { openDatabase, type At } from "./database.ts";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { devices, type Device } from "../../shared/schema/devices.ts";
import { type NotificationChoices } from "../../shared/schema/notifications.ts";
import { createKeys, type Keys, type Subscription } from "../push.ts";

export const keyLifetime = 10 * 60 * 1000;

// No I, L, O or U, which are easy to misread.
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const normalize = (key: string) => key.toUpperCase().replace(/[^0-9A-Z]/g, "");

// Holds only hashes: neither the database nor a backup of it can sign a device in.
export function openDevices(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, pairedAt TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS subscriptions (
      deviceId TEXT PRIMARY KEY, subscription TEXT NOT NULL,
      choices TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS quietDevices (deviceId TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS pushKeys (
      id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL
    ) STRICT;
  `);
  let offered: { hash: string; expiresAt: number } | undefined;
  return {
    // A new key replaces the previous one.
    offer() {
      const code = Array.from(
        { length: 10 },
        () => alphabet[randomInt(alphabet.length)],
      ).join("");
      offered = { hash: hash(code), expiresAt: Date.now() + keyLifetime };
      return {
        key: code.slice(0, 5) + "-" + code.slice(5),
        expiresAt: new Date(offered.expiresAt).toISOString(),
      };
    },
    // Returns the device's token, which is not stored and cannot be read again.
    pair(key: string, name: string) {
      if (
        !offered ||
        Date.now() >= offered.expiresAt ||
        hash(normalize(key)) !== offered.hash
      )
        return;
      offered = undefined;
      const token = randomBytes(32).toString("base64url");
      db.prepare("INSERT INTO devices VALUES (?,?,?,?)").run(
        randomUUID(),
        hash(token),
        name,
        new Date().toISOString(),
      );
      return token;
    },
    find: (token: string) =>
      db.prepare("SELECT id FROM devices WHERE tokenHash=?").get(hash(token))
        ?.id as string | undefined,
    list: (): Device[] =>
      devices.parse(
        db
          .prepare(
            "SELECT id,name,pairedAt FROM devices ORDER BY pairedAt DESC",
          )
          .all(),
      ),
    remove(id: string) {
      db.prepare("DELETE FROM subscriptions WHERE deviceId=?").run(id);
      db.prepare("DELETE FROM quietDevices WHERE deviceId=?").run(id);
      db.prepare("DELETE FROM devices WHERE id=?").run(id);
    },
    // Browsers tie a subscription to these keys, so they never change.
    pushKeys(): Keys {
      db.prepare("INSERT OR IGNORE INTO pushKeys VALUES (1,?)").run(
        JSON.stringify(createKeys()),
      );
      const row = db.prepare("SELECT value FROM pushKeys").get()!;
      return JSON.parse(row.value as string);
    },
    subscribe(
      id: string,
      to: Subscription,
      { remind, ...choices }: NotificationChoices,
    ) {
      // Apart from the other choices, because an older page refuses a field that it does not
      // know.
      if (remind === false)
        db.prepare("INSERT OR IGNORE INTO quietDevices VALUES (?)").run(id);
      if (remind)
        db.prepare("DELETE FROM quietDevices WHERE deviceId=?").run(id);
      db.prepare("INSERT OR REPLACE INTO subscriptions VALUES (?,?,?)").run(
        id,
        JSON.stringify(to),
        JSON.stringify(choices),
      );
    },
    unsubscribe(id: string) {
      db.prepare("DELETE FROM subscriptions WHERE deviceId=?").run(id);
    },
    subscriptions: () =>
      db
        .prepare(
          `SELECT s.*, q.deviceId IS NOT NULL AS quiet
           FROM subscriptions s LEFT JOIN quietDevices q USING (deviceId)`,
        )
        .all()
        .map((row) => ({
          deviceId: row.deviceId as string,
          to: JSON.parse(row.subscription as string) as Subscription,
          choices: {
            ...(JSON.parse(row.choices as string) as NotificationChoices),
            remind: !row.quiet,
          },
        })),
    close: () => db.close(),
  };
}
