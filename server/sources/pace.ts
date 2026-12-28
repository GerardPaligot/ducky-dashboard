import { type Gate } from "./gate.ts";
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

// "pulls" is for the pull requests and what became of them, "step" for the rest of what a
// step looks at, and "page" for what only a page shows.
type Reading = "pulls" | "step" | "page";

const nameOf = (repository: string) => repository.toLowerCase();

// Slows down what Ducky reads from GitHub only to show it. A workflow, a plan, a merge
// and every other action read without it.
export function createPace(
  points: Pick<Points, "level">,
  // A repository that is paused rests until its owner turns it on again.
  gate: Pick<Gate, "isPaused"> = { isPaused: () => false },
) {
  const opened = new Map<string, number>();
  const worked = new Map<string, number>();
  let waiting = new Set<string>();
  let clickedAt = -Infinity;
  // Until then, nothing is known to be quiet.
  let told = false;
  const isRecent = (times: Map<string, number>, name: string, within: number) =>
    Date.now() - (times.get(name) ?? -Infinity) < within;
  const isOpen = (repository: string) =>
    isRecent(opened, nameOf(repository), pageOpen);
  // Only a click makes it shorter than `least`.
  function restOf(
    repository: string,
    readAt: number,
    reading: Reading,
    least: number,
  ) {
    if (readAt < clickedAt) return 0;
    const name = nameOf(repository);
    const waits = waiting.has(name);
    if (reading !== "page" && waits) return least;
    const level = points.level();
    const { shown, quiet } = rests[level];
    const isShown =
      !told ||
      waits ||
      // One read for each repository also says whether the rest changed.
      (reading === "pulls" && level === "normal") ||
      isOpen(repository) ||
      isRecent(worked, name, afterWork);
    return Math.max(least, isShown ? shown : quiet);
  }
  return {
    isOpen,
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
    rest: (
      repository: string,
      readAt: number,
      reading: Reading = "page",
      least = 0,
    ) =>
      gate.isPaused("code", repository)
        ? Infinity
        : restOf(repository, readAt, reading, least),
    // Its issues can be paused without its code, and the other way round.
    restOfIssues: (repository: string, readAt: number, least = 0) =>
      restOf(repository, readAt, "page", least),
  };
}

export type Pace = ReturnType<typeof createPace>;
