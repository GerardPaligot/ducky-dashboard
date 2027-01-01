import { openDatabase, type At } from "./database.ts";
import { z } from "zod";

const time = z.iso.datetime();

const reminder = z.object({
  // `key(entry)` in `shared/state/work.ts`.
  item: z.string(),
  // What the item waits for. Another one is a new wait.
  wait: z.string(),
  since: time,
  // When each one was sent, or replaced by the last one.
  first: time.optional(),
  last: time.optional(),
  // When Ducky last saw this wait, at most an hour late.
  seenAt: time,
});

export type Reminder = z.infer<typeof reminder>;

// The waits that Ducky reminds of. An older release ignores this table.
export function openReminders(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS reminders (
      item TEXT PRIMARY KEY, wait TEXT NOT NULL, since TEXT NOT NULL,
      first TEXT, last TEXT, seenAt TEXT NOT NULL
    ) STRICT
  `);
  return {
    list: () =>
      db
        .prepare("SELECT * FROM reminders")
        .all()
        .map(({ first, last, ...row }) =>
          reminder.parse({
            ...{ ...row, first: first ?? undefined },
            last: last ?? undefined,
          }),
        ),
    save({ first, item, last, seenAt, since, wait }: Reminder) {
      db.prepare("INSERT OR REPLACE INTO reminders VALUES (?,?,?,?,?,?)").run(
        ...([item, wait, since] as const),
        ...([first ?? null, last ?? null, seenAt] as const),
      );
    },
    remove(item: string) {
      db.prepare("DELETE FROM reminders WHERE item=?").run(item);
    },
    close: () => db.close(),
  };
}
