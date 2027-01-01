import { DatabaseSync } from "node:sqlite";
import { type NotificationChoices } from "../shared/schema/notifications.ts";
import { openDevices } from "./storage/devices.ts";
import { type World } from "./workflows.fixture.ts";

export const wanted = { agents: true, prs: false, titles: false };

type Timed = Pick<World, "dbPath" | "observe" | "pass" | "state">;

// A paired device for each choice.
export function pair(
  w: Pick<World, "dbPath">,
  ...choices: NotificationChoices[]
) {
  const devices = openDevices(w.dbPath);
  for (const [i, choice] of choices.entries())
    devices.subscribe(
      "device" + i,
      {
        endpoint: "https://fcm.googleapis.com/" + i,
        keys: { p256dh: "", auth: "" },
      },
      choice,
    );
  devices.close();
}

// The next time that the clock of the computer shows this. Nothing looks meanwhile.
export function until(w: Pick<World, "pass">, hours: number, minutes = 0) {
  const next = new Date();
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  w.pass((next.getTime() - Date.now()) / 60_000);
}

// Only the reminders since the last time, without the news.
export const reminders = ({ state }: Pick<World, "state">) =>
  state.pushed
    .splice(0)
    .filter(({ title }) => /still waits? for you/i.test(title));

// What a device hears after these minutes, in one line for each message.
export async function after(w: Timed, minutes: number) {
  w.pass(minutes);
  await w.observe();
  return reminders(w).map(({ body }) => body);
}

export const rows = ({ dbPath }: Pick<World, "dbPath">) => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const found = db.prepare("SELECT * FROM reminders").all();
  db.close();
  return found;
};
