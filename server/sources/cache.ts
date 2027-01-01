import { AsyncLocalStorage } from "node:async_hooks";
import { type z } from "zod";
import { Refusal } from "../refusal.ts";
import { Paused } from "./gate.ts";
import { joined } from "../refresh-log.ts";
import { clicked, clickWait } from "../refreshes.ts";

// Long enough to share one failure between callers, short enough for the next
// refresh to try again.
const failureSeconds = 10;

// For an answer that lacks something again.
const lackingSeconds = 60;

// How long a page waits for one source, before it shows what it knows without it.
export const patience = 3000;

// How a refresh waits. `unhurried` waits for every source, because without a list it
// would replace what was saved. `touched` follows an action, and only waits for what the
// action did not make wrong. `patient` is a check without a page, which can wait longer for
// another computer.
export const waits = new AsyncLocalStorage<{
  unhurried?: boolean;
  touched?: boolean;
  patient?: boolean;
}>();

// Whether somebody looks at a page that waits.
export function isPage() {
  const store = waits.getStore();
  return !!store && !store.unhurried && !store.patient;
}

// A source did not answer in the time that a page waits. Its read goes on.
export class StillReading extends Error {
  constructor() {
    super("Still reading");
  }
}

// The answer of `read`, or `fallback` when a page waited long enough for it.
export async function inTime<T, F>(
  read: Promise<T>,
  fallback: () => F,
  ms = patience,
): Promise<T | F> {
  if (waits.getStore()?.unhurried) return read;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(resolve, ms, "late");
  });
  try {
    const found = await Promise.race([read.then((value) => ({ value })), late]);
    return found === "late" ? fallback() : found.value;
  } finally {
    clearTimeout(timer);
  }
}

// Told why the last reads failed, when an older answer stands for them.
export type Late = (error: unknown, readAt: number) => void;

// The same for the service of a repository.
export type LateIn = (repository: string) => Late;

// For a caller that shows an older answer without saying so.
export const quietly: Late = () => {};

// How long an answer is good for.
type Seconds<T> = number | ((value: T) => number);

// Keeps the answer of a read. Without `late`, a caller gets an answer that has not
// expired, or the failure. A change relies on that. With `late`, it gets the last
// good answer at once while a new one is read, and hears of the second failure.
export function cached<T>(
  load: () => Promise<T>,
  seconds: Seconds<T>,
  // Marks an answer that lacks something a later read could find.
  partial: (value: T) => boolean = () => false,
  // How many seconds the last good answer is enough with `late`, also when it expired.
  rest: (value: T, readAt: number) => number = () => 0,
  // Told when a read starts.
  started?: () => void,
) {
  // The last read. It can still run, or have failed.
  // `early` is from when it can join a call that is made anyway.
  let last:
    | { value: Promise<T>; expires: number; early: number; at: number }
    | undefined;
  let good: { value: T; readAt: number } | undefined;
  let failures = 0;
  let problem: unknown;
  // How many answers in a row lacked something.
  let lacking = 0;
  // Something changed since `good` was read.
  let outdated = false;
  // After such a change, `good` stands for a page that follows an action, until a new
  // read ends.
  let renewed = false;
  const due = () => !last || Date.now() >= last.expires;
  const isEnough = () =>
    good &&
    !outdated &&
    !renewed &&
    Date.now() < good.readAt + 1000 * rest(good.value, good.readAt);
  function read() {
    if (last && !due()) return last.value;
    const readAt = Date.now();
    const entry = {
      value: load(),
      expires: Infinity,
      early: Infinity,
      at: readAt,
    };
    last = entry;
    started?.();
    entry.value.then(
      (value) => {
        // It started before a change.
        if (last !== entry) return;
        lacking = partial(value) ? lacking + 1 : 0;
        const lasts = typeof seconds === "function" ? seconds(value) : seconds;
        const ms =
          1000 *
          (lacking > 1
            ? Math.min(lasts, lackingSeconds)
            : lacking
              ? failureSeconds
              : lasts);
        entry.expires = readAt + ms;
        entry.early = readAt + ms / 2;
        // One failed part must not hide what the complete answer had.
        if (lacking === 1 && good && !outdated && !renewed) {
          failures++;
          problem = Error("Incomplete answer");
          return;
        }
        good = { value, readAt };
        failures = 0;
        outdated = renewed = false;
      },
      (error: unknown) => {
        if (last !== entry) return;
        // Nothing was asked, so this says nothing about the last answer.
        if (error instanceof Paused) {
          entry.expires = 0;
          return;
        }
        entry.expires = Date.now() + failureSeconds * 1000;
        failures++;
        problem = error;
        // A refusal is an answer, so the older one is wrong.
        if (error instanceof Refusal) good = undefined;
      },
    );
    return entry.value;
  }
  // When a caller last wanted it.
  let askedAt = -Infinity;
  async function get(late?: Late): Promise<T> {
    askedAt = Date.now();
    const since = clicked()?.since;
    // What was read before the click on Refresh counts as expired.
    if (since !== undefined && last && last.at < since) last = undefined;
    if (!late) return joined(read());
    if (
      since === undefined &&
      good &&
      !outdated &&
      !(renewed && !waits.getStore()?.touched)
    ) {
      if (due() && !isEnough()) read().catch(() => {});
    } else {
      // It failed and nothing stands for it, so the next try is not waited for.
      if (!good && failures) {
        read().catch(() => {});
        throw problem;
      }
      try {
        // Another call can forget it meanwhile, so `good` may not hold it.
        return await inTime(
          joined(read()),
          () => {
            const slow = new StillReading();
            if (!good) throw slow;
            late(slow, good.readAt);
            return good.value;
          },
          since === undefined ? patience : clickWait,
        );
      } catch (error) {
        if (!good) throw error;
      }
    }
    if (failures > 1) late(problem, good.readAt);
    return good.value;
  }
  // Something changed. A read that runs is from before.
  function outdate() {
    last = undefined;
    renewed = true;
  }
  return Object.assign(get, {
    // Reads it before its caller asks again, when that one still does.
    ahead() {
      if (!good || isEnough() || Date.now() - askedAt >= wantedFor) return;
      if (last && !due() && Date.now() < last.early) return;
      last = undefined;
      read().catch(() => {});
    },
    // The next call starts a new read. A page that follows an action does not wait for
    // it, and others do.
    outdate,
    // Whether a call starts a read.
    due: (late = false) => due() && !(late && isEnough()),
    // Whether the last read failed.
    failing: () => failures > 0,
    // The last good answer, without a read.
    peek: () => good?.value,
    // When that one was read.
    readAt: () => good?.readAt,
    // The next call waits for a new answer. The older one only stands for a failure.
    forget() {
      last = undefined;
      outdated = true;
    },
    // The same, and the new read starts at once.
    renew() {
      outdate();
      read().catch(() => {});
    },
    // An answer from before Ducky started.
    restore(value: T, readAt: number) {
      good ??= { value, readAt };
    },
    // Forgets, and gives the older answer that stands for a failure.
    replace(value: T) {
      last = undefined;
      outdated = true;
      good = { value, readAt: Date.now() };
    },
  });
}

// A page and the refresh of the tasks at work ask again within this.
const wantedFor = 90_000;

// The caches whose answers share a call for each repository: a read of one also starts
// the others of that repository that are due, or past half of their time. So they come
// to be due together.
export function together(groupOf: (key: string) => string) {
  const caches: Map<string, { ahead: () => void }>[] = [];
  let starting = false;
  return {
    caches,
    start(key: string) {
      if (starting) return;
      starting = true;
      const group = groupOf(key);
      try {
        for (const entries of caches)
          for (const [other, one] of [...entries])
            if (groupOf(other) === group) one.ahead();
      } finally {
        starting = false;
      }
    },
  };
}

export function byKey<T>(
  load: (key: string) => Promise<T>,
  seconds: Seconds<T>,
  partial?: (value: T) => boolean,
  limit = 32,
  rest?: (key: string, value: T, readAt: number) => number,
  shared?: ReturnType<typeof together>,
) {
  const entries = new Map<string, ReturnType<typeof cached<T>>>();
  shared?.caches.push(entries);
  function entry(key: string) {
    const get =
      entries.get(key) ??
      cached(
        () => load(key),
        seconds,
        partial,
        rest && ((...good) => rest(key, ...good)),
        shared && (() => shared.start(key)),
      );
    // The one that was not used for the longest time goes first.
    entries.delete(key);
    if (entries.size >= limit) entries.delete(entries.keys().next().value!);
    entries.set(key, get);
    return get;
  }
  return Object.assign((key: string, late?: Late) => entry(key)(late), {
    due: (key: string, late?: boolean) => entries.get(key)?.due(late) ?? true,
    peek: (key: string) => entries.get(key)?.peek(),
    readAt: (key: string) => entries.get(key)?.readAt(),
    replace: (key: string, value: T) => entry(key).replace(value),
    restore: (key: string, value: T, readAt: number) =>
      entry(key).restore(value, readAt),
    // The names of repositories ignore case.
    last(key: string) {
      for (const [known, get] of entries)
        if (known.toLowerCase() === key.toLowerCase() && get.peek())
          return get.peek();
    },
    forget(key: string) {
      for (const [known, get] of entries)
        if (known.toLowerCase() === key.toLowerCase()) get.forget();
    },
    renew(key: string) {
      for (const [known, get] of entries)
        if (known.toLowerCase() === key.toLowerCase()) get.renew();
    },
    forgetAll(matches: (key: string) => boolean) {
      for (const [known, get] of entries) if (matches(known)) get.forget();
    },
    outdate(matches: (key: string) => boolean) {
      for (const [known, get] of entries) if (matches(known)) get.outdate();
    },
  });
}

// A cache whose answers can stay after a restart. One from a version of Ducky that kept
// something else does not fit any more, and is read again after the pause.
export const keeps = <T>(
  cache: Pick<ReturnType<typeof byKey<T>>, "peek" | "readAt" | "restore">,
  answer: z.ZodType<T>,
) => ({
  peek: (key: string): unknown => cache.peek(key),
  readAt: cache.readAt,
  restore(key: string, value: unknown, readAt: number) {
    const { data, success } = answer.safeParse(value);
    if (success) cache.restore(key, data, readAt);
  },
});

// Gathers the items that are wanted in the same moment for a key, so that they share a
// call. That one gives what finds each item in its answer.
export function gathered<Item, T>(
  load: (key: string, items: Item[]) => Promise<(item: Item) => T>,
  // How many items one call can hold.
  size = Infinity,
) {
  type Group = { items: Item[]; answer: Promise<(item: Item) => T> };
  const groups = new Map<string, Group>();
  return (key: string, item: Item): Promise<T> => {
    let group = groups.get(key);
    if (!group || group.items.length >= size) {
      const items: Item[] = [];
      const answer = Promise.resolve().then(() => {
        if (groups.get(key)?.items === items) groups.delete(key);
        return load(key, items);
      });
      group = { items, answer };
      groups.set(key, group);
    }
    group.items.push(item);
    return group.answer.then((find) => find(item));
  };
}

// Each item can start a command, so only a few run together.
export async function inBatches<T>(
  items: T[],
  run: (item: T) => Promise<void>,
) {
  for (let i = 0; i < items.length; i += 8)
    await Promise.all(items.slice(i, i + 8).map(run));
}

// Runs only a few calls at the same time, whoever makes them. The others wait.
export function atMost<Args extends unknown[], T>(
  limit: number,
  run: (...args: Args) => Promise<T>,
) {
  let free = limit;
  const waiting: (() => void)[] = [];
  return async (...args: Args) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await run(...args);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
