// Tells the devices again about what still waits for the owner: once after 15 minutes, and a
// last time after 4 hours. `shared/state/reminders.ts` says what gets one.
import { pullsProblem } from "../shared/links.ts";
import { decidesAt, decidesText, whenOf } from "../shared/later.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { needs } from "../shared/state/needs.ts";
import { reminderOf, waitOf } from "../shared/state/reminders.ts";
import { key, toolsProblem, type QueueItem } from "../shared/state/work.ts";
import { type Context } from "./context.ts";
import { type Message } from "./push.ts";
import { type Reminder } from "./storage/reminders.ts";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const firstAfter = 15 * minute;
const lastAfter = 4 * hour;
// Two reminders of one wait are never closer than this, such as in the morning.
const between = hour;

// From this hour of the evening until this one of the morning, in the time of the computer.
const night = { from: 22, until: 8 };

// How long Ducky keeps a wait whose item is in no list, such as while its tool is silent.
const keptFor = 7 * day;

const isNight = (now: number) => {
  const hours = new Date(now).getHours();
  return hours >= night.from || hours < night.until;
};

// Which reminder a wait gets now. `decides` when the work goes on without the owner, so that
// the last one has nothing to say.
export function due(
  { first, last, since }: Pick<Reminder, "first" | "last" | "since">,
  now: number,
  decides: boolean,
): "first" | "last" | undefined {
  if (last || isNight(now)) return;
  const waited = now - Date.parse(since);
  if (
    !decides &&
    waited >= lastAfter &&
    (!first || now - Date.parse(first) >= between)
  )
    return "last";
  return !first && waited >= firstAfter ? "first" : undefined;
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

function lengthOf(waited: number) {
  if (waited < hour) return count(Math.floor(waited / minute), "minute");
  return waited < 2 * day
    ? count(Math.floor(waited / hour), "hour")
    : count(Math.floor(waited / day), "day");
}

const capital = (words: string) => words[0].toUpperCase() + words.slice(1);

// As much as a lock screen shows.
const longest = 200;

type Late = { item: QueueItem; words: string; since: string };

// When something happens to an item without an answer. Not once that time is long over, such
// as while nobody can say who wrote the task. The owner is then reminded as before.
function decidesSoon(item: QueueItem, now: number) {
  const decides = decidesAt(item);
  return decides && Date.parse(decides.at) > now - hour ? decides : undefined;
}

// What happens first without an answer: what the Chief of Staff decides, and what Ducky sends
// back.
function nextOf(items: Late[], now: number) {
  const all = items
    .flatMap(({ item }) => decidesSoon(item, now) ?? [])
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return all
    .filter((one, i) => all.findIndex((d) => d.sends === one.sends) === i)
    .map((one) => decidesText(one, whenOf(one.at, now)))
    .join(" ");
}

export function reminderMessage(
  items: Late[],
  titles: boolean,
  now: number,
): Message {
  const next = nextOf(items, now);
  // The time stays readable, whatever is before it.
  const withNext = (text: string) => {
    const most = longest - (next ? next.length + 2 : 0);
    const cut = text.length > most ? text.slice(0, most - 1) + "…" : text;
    return next ? `${cut}. ${next}` : cut;
  };
  if (items.length > 1) {
    const kinds = new Set(items.map(({ words }) => capital(words)));
    const waited = Math.max(...items.map((i) => now - Date.parse(i.since)));
    return {
      title: `${items.length} items still wait for you`,
      body: withNext(`Up to ${lengthOf(waited)}: ${[...kinds].join(" · ")}`),
      path: "/#overview",
    };
  }
  const [{ item, since, words }] = items;
  const { value } = item.entry;
  const title = titles && "title" in value ? " · " + value.title : "";
  const text = `${capital(words)}, ${lengthOf(now - Date.parse(since))}${title}`;
  return {
    title: "Still waits for you",
    body: withNext(text),
    path: "/#open/" + encodeURIComponent(key(item.entry)),
  };
}

// What waits now and gets a reminder, each item once.
function waiting({ groups, waiting }: ReturnType<typeof needs>) {
  const found = new Map<string, { item: QueueItem; words: string }>();
  for (const item of [...groups.flatMap((g) => g.items), ...waiting]) {
    const words = reminderOf(item);
    const id = key(item.entry);
    if (words) found.set(id, { item, words });
  }
  // Its workflow says it already.
  const pulls = [...found.values()].flatMap(({ item: { entry } }) =>
    entry.kind === "Workflow" && entry.value.pull
      ? entry.value.pull.url.toLowerCase()
      : [],
  );
  for (const [id, { item }] of found)
    if (
      item.entry.kind === "PR" &&
      pulls.includes(item.entry.value.url.toLowerCase())
    )
      found.delete(id);
  return found;
}

// The items whose state Ducky knows now, so that one which needs nobody ended its wait. A
// source that does not answer says nothing.
function known(data: Snapshot) {
  const isRead = (state?: { kind: string; unread?: true }) => !state?.unread;
  const ids = (kind: string, list: { id: string }[] = []) =>
    list.map(({ id }) => `${kind}:${id}`);
  return new Set([
    ...ids("Workflow", data.workflows?.runs),
    ...ids(
      "Design",
      data.designs?.filter((d) => isRead(d.state) && isRead(d.opinion?.state)),
    ),
    ...ids("Roadmap", data.roadmaps),
    ...ids("Split", data.splits),
    ...ids("Plan", data.plans?.list),
    ...ids("Result", data.completions),
    ...(toolsProblem(data.errors) ? [] : ids("Agent", data.agents)),
    ...(pullsProblem(data.errors)
      ? []
      : data.prs.map((value) => key({ kind: "PR", value }))),
  ]);
}

type Ducky = Pick<Context, "devices" | "notify" | "reminders">;

export async function remind(
  { devices, notify, reminders }: Ducky,
  data: Snapshot,
  now = Date.now(),
) {
  const at = new Date(now).toISOString();
  const all = needs(data);
  const items = waiting(all);
  const rows = new Map(reminders.list().map((row) => [row.item, row]));
  const late: Late[] = [];
  for (const [id, { item, words }] of items) {
    const wait = waitOf(item, data);
    const before = rows.get(id);
    const same = before?.wait === wait.id ? before : undefined;
    const row: Reminder = same ?? {
      ...{ item: id, wait: wait.id, since: wait.since ?? at, seenAt: at },
    };
    const reminder = due(row, now, !!decidesSoon(item, now));
    // Before it is sent, so that a crash or a failure never sends it twice.
    if (reminder || !same || now - Date.parse(row.seenAt) > hour)
      reminders.save({
        ...{ ...row, seenAt: at },
        ...(reminder && { first: row.first ?? at }),
        ...(reminder === "last" && { last: at }),
      });
    if (reminder) late.push({ item, words, since: row.since });
  }
  const seen = known(data);
  for (const { item, seenAt } of rows.values())
    if (
      !items.has(item) &&
      !all.clicked.includes(item) &&
      (seen.has(item) || now - Date.parse(seenAt) > keptFor)
    )
      reminders.remove(item);
  if (!late.length) return;
  await Promise.all(
    devices.subscriptions().map(async ({ deviceId, to, choices }) => {
      if (!choices.agents || choices.remind === false) return;
      const message = reminderMessage(late, choices.titles, now);
      try {
        if (!(await notify(to, message))) devices.unsubscribe(deviceId);
      } catch {
        process.stderr.write("A notification could not be sent.\n");
      }
    }),
  );
}
