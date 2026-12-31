// What became of the merges: which ones were taken back, and which ones broke the default
// branch. It reads the code service in the background, only after something changed there,
// and keeps what it finds.
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Services } from "./services.ts";
import { type LastRead } from "./storage/aftermath.ts";
import { type Stores } from "./storage/index.ts";

const minute = 60_000;

// The longest time between two reads of the same repository, and the shortest.
const often = 10 * minute;
const seldom = 6 * 60 * minute;

// What changed just before the last read can show a little later.
const overlap = 10 * minute;

// How far back the first read goes. A page shows 30 days.
const first = 31 * 24 * 60 * minute;

const iso = (time: number) => new Date(time).toISOString();

export function createAftermath(
  services: Pick<Services, "readAftermath">,
  {
    aftermath,
    projects,
    results,
  }: Pick<Stores, "aftermath" | "projects" | "results">,
) {
  let closed = false;
  // By project, so that one does not wait for another.
  const looking = new Map<string, Promise<void>>();
  // The first reads that failed, which leave nothing in the database.
  const tried = new Map<string, number>();

  function isDue(repository: string, head: string, last?: LastRead) {
    const triedAt = last ? Date.parse(last.triedAt) : tried.get(repository);
    if (triedAt === undefined) return true;
    const rested = Date.now() - triedAt;
    if (rested < often) return false;
    return (
      !last ||
      last.failed ||
      last.waiting ||
      !head ||
      head !== last.head ||
      rested >= seldom
    );
  }

  async function look(data: Snapshot, shown: Set<string>) {
    const repositories = new Set(
      projects
        .list()
        .filter((p) => shown.has(p.id))
        .filter(hasCode)
        .map((p) => p.repository.toLowerCase()),
    );
    for (const repository of repositories) {
      const health = data.health?.find(
        (h) => h.repository.toLowerCase() === repository,
      );
      const head = health ? health.commit + " " + health.state.kind : "";
      const last = aftermath.state(repository);
      if (!isDue(repository, head, last)) continue;
      const startedAt = iso(Date.now());
      const from = last
        ? iso(Date.parse(last.readTo) - overlap)
        : iso(Math.max(Date.parse(results.since), Date.now() - first));
      // The code service has its own line in the log. A paused one did not answer either.
      const answer = await services
        .readAftermath(repository, from, aftermath.doubted(repository))
        .catch(() => undefined);
      if (closed) return;
      if (answer) {
        aftermath.save(repository, answer, startedAt, head);
        tried.delete(repository);
      } else {
        aftermath.fail(repository, startedAt, head);
        tried.set(repository, Date.parse(startedAt));
      }
    }
  }

  return {
    // In the background, one time after the other. It only reads the projects of the
    // answer, which is the one of an open project.
    follow(data: Snapshot): Promise<void> {
      const shown = new Set(data.projects?.map((p) => p.id));
      const key = [...shown].sort().join();
      const running =
        looking.get(key) ??
        look(data, shown)
          .catch(() => {
            if (!closed)
              process.stderr.write(
                "Ducky could not note what became of the merges.\n",
              );
          })
          .finally(() => looking.delete(key));
      looking.set(key, running);
      return running;
    },
    noted: async () => void (await Promise.all(looking.values())),
    close() {
      closed = true;
    },
  };
}
