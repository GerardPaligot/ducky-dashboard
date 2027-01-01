// The time of each part of a refresh, and one line in the log while refreshes are slow.
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

export type Part =
  "agent tools" | "Git" | "pull requests" | "tasks" | "workflows" | "Ducky";

// A full refresh that takes longer than this is slow.
const slow = 5000;

type Running = { open: number; since: number; spent: number };

// The parts of the refresh that the current call belongs to.
const current = new AsyncLocalStorage<Map<Part, Running>>();

function begin(parts: Map<Part, Running>, name: Part) {
  const part = parts.get(name) ?? { open: 0, since: 0, spent: 0 };
  parts.set(name, part);
  if (!part.open++) part.since = performance.now();
  // The time during which at least one call of the part ran.
  return () => {
    if (!--part.open) part.spent += performance.now() - part.since;
  };
}

// The part of each call that was counted.
const partOf = new WeakMap<Promise<unknown>, Part>();

// Counts a call for the refresh that it is made in.
export function timed<T>(name: Part, run: () => Promise<T>) {
  const made = count(name, run);
  partOf.set(made, name);
  return made;
}

// Counts the wait for a read that something else can have started.
export function joined<T>(read: Promise<T>) {
  const name = partOf.get(read);
  return name ? timed(name, () => read) : read;
}

async function count<T>(name: Part, run: () => Promise<T>) {
  const parts = current.getStore();
  if (!parts) return run();
  const end = begin(parts, name);
  try {
    return await run();
  } finally {
    end();
  }
}

export function createRefreshLog(write: (line: string) => void) {
  let wasSlow = false;
  return {
    async refresh<T>(build: () => Promise<T>) {
      const parts = new Map<Part, Running>();
      const started = performance.now();
      const processor = process.cpuUsage();
      try {
        return await current.run(parts, build);
      } finally {
        const total = performance.now() - started;
        // Ducky's own code is the processor time of this process meanwhile.
        const { user, system } = process.cpuUsage(processor);
        parts.set("Ducky", {
          ...{ open: 0, since: 0 },
          spent: Math.min(total, (user + system) / 1000),
        });
        note(total, parts);
      }
    },
  };
  // No title, name, path or ID. The same slowness that goes on is written once.
  function note(total: number, parts: Map<Part, Running>) {
    const seconds = (ms: number) => Math.round(ms / 1000);
    if (total > slow === wasSlow) return;
    wasSlow = total > slow;
    if (!wasSlow) return write("A refresh takes less than 5 s again.");
    const [name, part] = [...parts].sort(
      ([, a], [, b]) => b.spent - a.spent,
    )[0];
    write(
      `A refresh took ${seconds(total)} s. The slowest part: ${name}, ${seconds(part.spent)} s.`,
    );
  }
}

export type RefreshLog = ReturnType<typeof createRefreshLog>;

// The same object, whose calls count for the part "Git" of a refresh. `asked` hears of
// each one.
export const timedCalls = <T extends object>(
  git: T,
  asked: (name: string, args: unknown[]) => void = () => {},
): T =>
  new Proxy(git, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const made: unknown = value.apply(target, args);
        if (!(made instanceof Promise)) return made;
        asked(String(key), args);
        return timed("Git", () => made);
      };
    },
  });
