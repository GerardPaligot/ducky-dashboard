// The newest state that Ducky knows of each task and pull request, so that an older
// answer never takes its place.
import {
  isNewer,
  knownPull,
  knownTask,
  newerPull,
  newerTask,
  type Known,
} from "../shared/latest.ts";
import { pullAt } from "../shared/links.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type Services } from "./services.ts";

// Of each kind. The one that was learned longest ago goes first.
const most = 2000;

function remembered<T>() {
  const known = new Map<string, Known<T>>();
  return {
    get: (key: string) => known.get(key),
    learn(key: string, next: Known<T>) {
      const last = known.get(key);
      if (last && !isNewer(next, last)) return;
      known.delete(key);
      known.set(key, next);
      if (known.size > most) known.delete(known.keys().next().value!);
    },
  };
}

// A time that is later than now would win for ever.
function notLater<T>(known: Known<T>): Known<T> {
  const now = Date.now();
  const late = !!known.changedAt && Date.parse(known.changedAt) > now;
  return {
    ...known,
    readAt: Math.min(known.readAt, now),
    ...(late && { changedAt: new Date(now).toISOString() }),
  };
}

export function createLatest() {
  const pulls = remembered<PR>();
  const tasks = remembered<Task>();
  const keyOf = (url: string) => url.toLowerCase();
  return {
    pulls(list: PR[]): PR[] {
      return list.flatMap((pr) => {
        const key = keyOf(pr.url);
        const before = pulls.get(key);
        // With what it did not read, which the older state has.
        const whole = newerPull(pr, before) ?? pr;
        pulls.learn(key, notLater({ ...knownPull(pr), value: whole }));
        return newerPull(pr, pulls.get(key)) ?? [];
      });
    },
    tasks(list: Task[]): Task[] {
      return list.map((task) => {
        const whole = newerTask(task, tasks.get(task.id));
        tasks.learn(task.id, notLater({ ...knownTask(task), value: whole }));
        return newerTask(task, tasks.get(task.id));
      });
    },
    // A pull request that is not open any more, as a read from `readAt` said.
    end(url: string, readAt: number, closedAt?: string) {
      const changedAt = closedAt ?? new Date(readAt).toISOString();
      pulls.learn(keyOf(url), notLater({ ended: true, readAt, changedAt }));
    },
  };
}

export type Latest = ReturnType<typeof createLatest>;

type Ends = Pick<
  Services,
  | "readMergeFacts"
  | "readOpenPR"
  | "readOutcomes"
  | "readPRState"
  | "settleMerge"
>;

// The reads that say that a pull request is not open any more, so that no older list
// shows it again. `from` can change after this call, so each read looks it up again.
export function learnEnds(from: Ends, latest: Latest): Ends {
  return {
    async readPRState(url) {
      const readAt = Date.now();
      const state = await from.readPRState(url);
      if (state !== "OPEN") latest.end(url, readAt);
      return state;
    },
    async readMergeFacts(repository, number) {
      const readAt = Date.now();
      const facts = await from.readMergeFacts(repository, number);
      if (facts.state !== "OPEN") latest.end(facts.url, readAt);
      return facts;
    },
    async readOpenPR(repository, number) {
      const readAt = Date.now();
      const pr = await from.readOpenPR(repository, number);
      if (!pr) latest.end(pullAt(repository, number), readAt);
      return pr;
    },
    readOutcomes(repository, wanted, late) {
      const readAt = Date.now();
      const found = from.readOutcomes(repository, wanted, late);
      for (const outcomes of found.values())
        outcomes.then(
          (all) => {
            // Only with the time of its end, because the answer can be an older one.
            for (const { url, state, closedAt } of all)
              if (state !== "OPEN" && closedAt)
                latest.end(url, readAt, closedAt);
          },
          () => {},
        );
      return found;
    },
    settleMerge(url, closes) {
      from.settleMerge(url, closes);
      latest.end(url, Date.now());
    },
  };
}
