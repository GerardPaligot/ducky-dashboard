import { type Level, type Points } from "./points.ts";

// A page asks more often than this while it is open.
const pageOpen = 40_000;

// An agent that ended can have opened a pull request just before.
const afterWork = 300_000;

// How old an answer can be before a page reads it again, in seconds. A page that is open
// and a project where an agent works count as shown.
const rests: Record<Level, { shown: number; quiet: number }> = {
  normal: { shown: 0, quiet: 300 },
  saving: { shown: 120, quiet: 900 },
  reserve: { shown: Infinity, quiet: Infinity },
};

const nameOf = (repository: string) => repository.toLowerCase();

// Slows down what Ducky reads from GitHub only to show it. A workflow, a plan, a merge
// and every other action read without it.
export function createPace(points: Pick<Points, "level">) {
  const opened = new Map<string, number>();
  const worked = new Map<string, number>();
  let waiting = new Set<string>();
  let clickedAt = -Infinity;
  // Until then, nothing is known to be quiet.
  let told = false;
  const isRecent = (times: Map<string, number>, name: string, within: number) =>
    Date.now() - (times.get(name) ?? -Infinity) < within;
  return {
    // The owner asked for new data.
    clicked: () => void (clickedAt = Date.now()),
    // The page of this project is open.
    opened: (repository: string) =>
      void opened.set(nameOf(repository), Date.now()),
    // Where agents work now, and where a step of a workflow or of a plan waits for GitHub.
    follow(now: { working: string[]; waiting: string[] }) {
      told = true;
      waiting = new Set(now.waiting.map(nameOf));
      for (const name of now.working) worked.set(nameOf(name), Date.now());
    },
    // `needed` is for what such a step looks at. Only a click makes it shorter than `least`.
    rest(repository: string, readAt: number, needed = false, least = 0) {
      if (readAt < clickedAt) return 0;
      const name = nameOf(repository);
      const waits = waiting.has(name);
      if (needed && waits) return least;
      const { shown, quiet } = rests[points.level()];
      const isShown =
        !told ||
        waits ||
        isRecent(opened, name, pageOpen) ||
        isRecent(worked, name, afterWork);
      return Math.max(least, isShown ? shown : quiet);
    },
  };
}

export type Pace = ReturnType<typeof createPace>;
