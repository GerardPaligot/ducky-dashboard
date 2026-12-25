// The wait between two refreshes while a page is open.
const pause = 14_000;

// A page asks more often than this. Without one, only the check of each minute runs.
const pageOpen = 40_000;

// Counts what the owner and Ducky changed.
export function createChanges() {
  let count = 0;
  return { add: () => void count++, count: () => count };
}

export interface Shown<T> {
  value: T;
  // The time since the last refresh ended, in milliseconds.
  age: number;
  running: boolean;
}

// Shares one refresh between everything that asks for it, and keeps its result until
// the next one. A result from before a change is never used after it.
export function share<T>(
  build: () => Promise<T>,
  changes: ReturnType<typeof createChanges>,
  {
    // Without it, each request has its own refresh.
    kept = false,
    // Whether a result can be shown again.
    lasts = () => true,
  }: { kept?: boolean; lasts?: (value: T) => boolean } = {},
) {
  let done:
    { value: T; change: number; order: number; endedAt: number } | undefined;
  let running: { change: number; value: Promise<T> } | undefined;
  let started = 0;
  let endedAt = 0;
  let failing = false;
  let askedAt = -Infinity;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;

  const isCurrent = (run?: { change: number }) =>
    run?.change === changes.count();

  function start() {
    clearTimeout(timer);
    const change = changes.count();
    const order = ++started;
    const value = build();
    const run = { change, value };
    running = run;
    value
      .then(
        (value) => {
          failing = false;
          // A refresh that began earlier can end later.
          if (done && done.order > order) return;
          done =
            kept && lasts(value)
              ? { value, change, order, endedAt: Date.now() }
              : undefined;
        },
        () => {
          // The page only sees that its data gets old.
          if (kept && !failing)
            process.stderr.write("Ducky could not refresh its data.\n");
          failing = true;
        },
      )
      .then(() => {
        endedAt = Date.now();
        if (running !== run) return;
        running = undefined;
        plan();
      });
    return value;
  }

  function plan() {
    clearTimeout(timer);
    if (!kept || closed || running || Date.now() - askedAt > pageOpen) return;
    timer = setTimeout(start, Math.max(0, endedAt + pause - Date.now()));
    timer.unref();
  }

  // The refresh that runs, unless it is older than a change.
  const join = () =>
    kept && running && isCurrent(running) ? running.value : start();

  return {
    // For a page. It gets the last result at once.
    async show(now = false): Promise<Shown<T>> {
      askedAt = Date.now();
      if (now || !done || !isCurrent(done))
        return { value: await join(), age: 0, running: false };
      const { value } = done;
      const age = Date.now() - done.endedAt;
      if (!running) {
        // One that failed counts too, so the next one waits as long.
        if (Date.now() - endedAt >= pause) start();
        else plan();
      }
      return { value, age, running: !!running };
    },
    // For the check of each minute. An open page has already asked for a recent one.
    recent: async () =>
      done && isCurrent(done) && Date.now() - done.endedAt < pause
        ? done.value
        : join(),
    // A refresh that starts now.
    next: () => start(),
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
