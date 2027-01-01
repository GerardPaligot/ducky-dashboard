import { refreshes, type Click } from "./refreshes.ts";
import { everything, union, type Touch } from "./touched.ts";

// A page asks more often than this. Without one, only the check of each minute runs.
const pageOpen = 40_000;

// Older changes are then taken as a change of everything.
const remembered = 1000;

// What the owner and Ducky changed.
export function createChanges() {
  const last: Touch[] = [];
  const listeners = new Set<() => void>();
  let count = 0;
  return {
    count: () => count,
    add(touch: Touch = everything) {
      last.push(touch);
      if (last.length > remembered) last.shift();
      count++;
      listeners.forEach((listener) => listener());
    },
    // All that was changed after this count, as far as `concerns` keeps it.
    since(
      from: number,
      concerns: (touch: Touch) => Touch | undefined = (touch) => touch,
    ) {
      const missed = count - from;
      if (missed > last.length) return everything;
      return union(last.slice(last.length - missed).map(concerns));
    },
    listen(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type Changes = ReturnType<typeof createChanges>;

export interface Shown<T> {
  value: T;
  // The time since the last full refresh ended, in milliseconds.
  age: number;
  running: boolean;
  // When the build of this answer started. It never goes back.
  startedAt: number;
  // The answer is from before the restart.
  checking?: true;
  // What did not answer in time after a click on Refresh.
  unanswered?: string[];
  // What a page gets of the value, as JSON, made once.
  json(): string;
}

// What is there now, for who neither waits nor starts anything.
export type Last = {
  // What a page gets, as JSON.
  text: string;
  // When its oldest part was read.
  at: number;
  // Something changed since.
  behind: boolean;
  // The last refresh failed.
  failing: boolean;
  // From before the restart.
  restarted?: true;
};

// A page from before the restart.
export type Saved<T> = { value: T; text: string; at: number };

interface Result<T> {
  value: T;
  // The count of changes when its build started.
  change: number;
  order: number;
  startedAt: number;
  endedAt: number;
  // When its oldest part was read. A touched one takes the rest from the full refresh before
  // it.
  restAt: number;
  // It read only what was touched.
  touched: boolean;
  unanswered?: Set<string>;
  json(): string;
}

type Running<T> = {
  change: number;
  result: Promise<Result<T>>;
  // It reads only what was touched.
  touched?: true;
  // A click on Refresh asked for it.
  clicked?: true;
};

// Shares one refresh between everything that asks for it, and keeps its result until
// the next one. What a change touched is never shown from before it. A page gets it from
// a build that reads only that again, and a decision only from a full refresh.
export function share<T>(
  build: (touch?: Touch, click?: Click) => Promise<T>,
  changes: Changes,
  {
    // Without it, each request has its own refresh.
    kept = false,
    // Whether a result can be shown again.
    lasts = () => true,
    // What a page gets of a value.
    text = (value) => JSON.stringify(value),
    // The part of a change that this result shows.
    concerns,
    saved,
    // Told of each full refresh that a page can be shown.
    refreshed,
    every = refreshes.work.withPage,
  }: {
    // The seconds between two refreshes while a page is open.
    every?: number;
    kept?: boolean;
    lasts?: (value: T) => boolean;
    text?: (value: T) => string;
    concerns?: (touch: Touch) => Touch | undefined;
    saved?: () => Saved<T> | undefined;
    refreshed?: (json: () => string) => void;
  } = {},
) {
  // A page that asks a little early still starts one.
  const pause = (every - 1) * 1000;
  // What a page is shown.
  let done: Result<T> | undefined;
  // The last full refresh. A decision only gets this one.
  let full: Result<T> | undefined;
  // The value of the last full refresh, also when it is not kept.
  let seen: T | undefined;
  let running: Running<T> | undefined;
  let partly: Running<T> | undefined;
  let before: Saved<T> | undefined;
  let started = 0;
  // The end of the last full refresh, and of the last one that gave a result.
  let endedAt = 0;
  let readAt = 0;
  let failing = false;
  let askedAt = -Infinity;
  let openedAt = 0;
  let timer: NodeJS.Timeout | undefined;
  let unlisten: (() => void) | undefined;
  let closed = false;

  const changedSince = (change: number) => changes.since(change, concerns);
  const isCurrent = (run?: { change: number }) =>
    !!run && !changedSince(run.change);
  const pageIsOpen = () => !closed && Date.now() - askedAt <= pageOpen;

  async function make(touch?: Touch, click?: Click) {
    const change = changes.count();
    const order = ++started;
    const startedAt = Date.now();
    // Another full refresh can end during this build.
    const before = readAt;
    const value = await build(touch, click);
    const endedAt = Date.now();
    let made: string | undefined;
    return {
      ...{ value, change, order, startedAt, endedAt },
      restAt: touch ? before : endedAt,
      touched: !!touch,
      unanswered: click?.unanswered,
      json: () => (made ??= text(value)),
    };
  }

  // A result that began earlier can end later.
  function keep(result: Result<T>) {
    if (done && done.order > result.order) return;
    done = kept && lasts(result.value) ? result : undefined;
    before = undefined;
  }

  function start(click?: Click) {
    clearTimeout(timer);
    const run: Running<T> = {
      ...{ change: changes.count(), result: make(undefined, click) },
      ...(click && { clicked: true as const }),
    };
    running = run;
    run.result
      .then(
        (result) => {
          failing = false;
          readAt = result.endedAt;
          seen = result.value;
          if (!full || full.order < result.order)
            full = kept && lasts(result.value) ? result : undefined;
          // From before a change, so a page gets what reads that again on top of it.
          if (!isCurrent(result)) {
            if (done && !isCurrent(done) && pageIsOpen() && !isCurrent(partly))
              touched(done);
            return;
          }
          keep(result);
          if (done === result) refreshed?.(result.json);
        },
        () => {
          // The page only sees that its data gets old.
          if (kept && !failing)
            process.stderr.write("Ducky could not refresh its data.\n");
          failing = true;
        },
      )
      .catch(() => {})
      .then(() => {
        endedAt = Date.now();
        if (running !== run) return;
        running = undefined;
        plan();
      });
    return run;
  }

  // Reads again what was touched since `from`, and takes the rest as it was. A full
  // refresh follows at once.
  function touched(from: { change: number }) {
    const touch = changedSince(from.change);
    if (!touch || touch.kind === "everything") return join();
    const run = {
      ...{ change: changes.count(), result: make(touch) },
      touched: true as const,
    };
    partly = run;
    run.result.then(
      (result) => {
        keep(result);
        if (partly === run) partly = undefined;
        if (!closed && !isCurrent(running)) start();
      },
      () => {
        if (partly === run) partly = undefined;
      },
    );
    return run;
  }

  function plan() {
    clearTimeout(timer);
    if (!kept || running || !pageIsOpen()) return;
    timer = setTimeout(
      () => start(),
      Math.max(0, endedAt + pause - Date.now()),
    );
    timer.unref();
  }

  // The full refresh that runs, unless it is older than a change.
  const join = () =>
    kept && running && isCurrent(running) ? running : start();

  // A build that began before the click would give what was read before it.
  const fresh = () =>
    running?.clicked && isCurrent(running)
      ? running
      : start({ since: Date.now(), unanswered: new Set() });

  // Waits for a build. A full one that ends after a change is not shown.
  async function wait(run: Running<T>) {
    const result = await run.result;
    if (!kept || run.touched || isCurrent(result)) return result;
    // One that started later can have ended first.
    if (done && done.order > result.order && isCurrent(done)) return done;
    return (partly && isCurrent(partly) ? partly : touched(result)).result;
  }

  const answer = (result: Result<T>): Shown<T> => ({
    value: result.value,
    age: Math.max(0, Date.now() - readAt),
    running: !!running,
    startedAt: result.startedAt,
    ...(result.unanswered?.size && { unanswered: [...result.unanswered] }),
    json: result.json,
  });

  // The answer of a build that was waited for. A full refresh follows a touched one.
  async function waited(run: Running<T>) {
    const result = await wait(run);
    return { ...answer(result), running: result.touched };
  }

  // Starts what a change needs before a page asks, while one is open. No other starts
  // while one runs, so that many changes do not start as many builds.
  function react() {
    if (partly || !pageIsOpen() || !done || isCurrent(done)) return;
    touched(done);
  }

  const current = () =>
    full && full.change === changes.count() && Date.now() - full.endedAt < pause
      ? full
      : undefined;
  // A full refresh that started after the last change of any project.
  const decided = async () =>
    current() ??
    (kept && running && running.change === changes.count() ? running : start())
      .result;

  return {
    // For a page. It gets the last result at once.
    async show(now = false): Promise<Shown<T>> {
      if (!pageIsOpen()) openedAt = Date.now();
      askedAt = Date.now();
      if (kept) unlisten ??= changes.listen(react);
      if (now) return waited(fresh());
      if (done && isCurrent(done)) {
        if (!running) {
          // One that failed counts too, so the next one waits as long.
          if (Date.now() - endedAt >= pause) start();
          else plan();
        }
        return answer(done);
      }
      // What a change touched, on top of what was shown.
      if (done) {
        const run =
          partly && isCurrent(partly)
            ? partly
            : running && isCurrent(running)
              ? running
              : touched(done);
        return waited(run);
      }
      // Only before anything changed, because it can lack what an action did.
      before ??= kept && !changes.count() ? saved?.() : undefined;
      if (before && !changes.count()) {
        const { value, text, at } = before;
        if (!running) start();
        return {
          ...{ value, running: true, checking: true, startedAt: at },
          age: Math.max(0, Date.now() - at),
          json: () => text,
        };
      }
      return waited(join());
    },
    // For a decision. An open page has already asked for a recent one.
    recent: async () => (await decided()).value,
    // The same, with the age of what it gives.
    async recentShown() {
      const result = await decided();
      return {
        value: result.value,
        age: Math.max(0, Date.now() - result.endedAt),
        running: !!running,
      };
    },
    // When the page that asks for this opened. Undefined without one.
    openSince: () => (pageIsOpen() ? openedAt : undefined),
    // The last full refresh, without a wait.
    peek: () => seen,
    // The newest that is there, also from before a change or the restart. It starts nothing.
    last(): Last | undefined {
      // A full refresh that ended after a change is not shown, but can be the newer one.
      const result =
        done && full && full.order > done.order ? full : (done ?? full);
      if (result)
        return {
          ...{ text: result.json(), at: result.restAt, failing },
          behind: !isCurrent(result),
        };
      before ??= kept ? saved?.() : undefined;
      return (
        before && {
          ...{ text: before.text, at: before.at, failing },
          ...{ behind: changes.count() > 0, restarted: true },
        }
      );
    },
    // A refresh that starts now.
    next: async () => (await start().result).value,
    close() {
      closed = true;
      unlisten?.();
      clearTimeout(timer);
    },
  };
}
