import { type Level } from "../../server/sources/pace.ts";
import { type Headers } from "../../server/sources/run.ts";

// GitHub counts the requests of its two interfaces apart.
export type Pool = "core" | "graphql";

// `until` is absent when GitHub does not say when its limit ends.
export type Limit = { ends: number; until?: number; wait: number };

const hour = 3_600_000;

// Below the first one, only what nobody waits for is read less often. Below the second
// one, the rest is for the agents and the workflows.
const thresholds = { saving: 1500, reserve: 500 };

// The same end can differ by a second between two answers.
const sameEnd = 5_000;

// The points that the owner has left at GitHub, as its answers say it. Without points of
// its own.
export function createPoints() {
  // GitHub counts the requests of one account in more than one place, each with its own
  // end, and any of them can refuse the next request.
  type Counter = { left: number; limit: number; until: number };
  let counters: Counter[] = [];
  let uses: { at: number; name: string; points: number }[] = [];
  let countedFrom = Date.now();
  const limits = new Map<Pool, Limit>();

  function hear(headers: Headers) {
    if (headers.get("x-ratelimit-resource") !== "graphql") return;
    const [left, limit, reset] = ["remaining", "limit", "reset"].map((name) =>
      Number(headers.get("x-ratelimit-" + name) ?? NaN),
    );
    if (![left, limit, reset].every(Number.isFinite)) return;
    const until = reset * 1000;
    const known = counters.find((c) => Math.abs(c.until - until) < sameEnd);
    // Answers can come in another order.
    if (known) known.left = Math.min(known.left, left);
    else counters.push({ left, limit, until });
  }

  // The one that ends first with the fewest points. Undefined until GitHub answered in
  // this hour.
  function lowest(): Counter | undefined {
    counters = counters.filter((c) => c.until > Date.now());
    return counters.toSorted((a, b) => a.left - b.left || a.until - b.until)[0];
  }

  // The limit that holds the requests now. Without a pool, the one of them that ends last.
  function held(pool?: Pool) {
    const known = pool ? [limits.get(pool)] : [...limits.values()];
    return known
      .filter((limit) => !!limit && Date.now() < limit.ends)
      .toSorted((a, b) => b!.ends - a!.ends)[0];
  }

  function level(): Level {
    const left = lowest()?.left ?? Infinity;
    return left < thresholds.reserve
      ? "reserve"
      : left < thresholds.saving
        ? "saving"
        : "normal";
  }

  const usedSince = (time: number) =>
    uses.filter((use) => use.at >= time).reduce((n, u) => n + u.points, 0);

  return {
    hear,
    held,
    level,
    limits,
    lowest,
    // `name` says what was read, never of which repository.
    spend(name: string, points: number) {
      uses.push({ at: Date.now(), name, points });
    },
    // What the page shows.
    status() {
      const counter = lowest();
      const limit = held("graphql");
      const until = limit ? limit.until : counter?.until;
      return {
        level: limit ? ("reached" as const) : level(),
        left: counter?.left,
        limit: counter?.limit,
        until: until ? new Date(until).toISOString() : undefined,
        used: usedSince((counter?.until ?? Date.now()) - hour),
      };
    },
    // One line for each hour, or nothing before it ended.
    hourly(): string | undefined {
      const now = Date.now();
      if (now - countedFrom < hour) return;
      const reads = new Map<string, number>();
      for (const { at, name, points } of uses)
        if (at >= countedFrom) reads.set(name, (reads.get(name) ?? 0) + points);
      const most = [...reads]
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5)
        .map(([name, points]) => `${name} ${points}`);
      const counter = lowest();
      const line = [
        counter
          ? `${counter.left} of ${counter.limit} points left until ${new Date(counter.until).toISOString()}`
          : "points left unknown",
        `Ducky used about ${usedSince(countedFrom)}`,
        ...(most.length ? ["most for " + most.join(", ")] : []),
      ].join(" · ");
      countedFrom = now;
      uses = uses.filter((use) => use.at > now - hour);
      return line;
    },
  };
}

export type Points = ReturnType<typeof createPoints>;
