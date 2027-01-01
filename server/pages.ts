// What a page gets of a snapshot, and the last one of each page, kept for a restart.
import { forOverview } from "../shared/history.ts";
import { repositoryOf } from "../shared/links.ts";
import { codeServices, taskServices } from "../services/index.ts";
import { snapshot, type Snapshot } from "../shared/schema/snapshot.ts";
import { type openPages } from "./storage/pages.ts";

// Without the page token and the state of the refresh, which each answer adds.
export const pageText = ({ csrf: _, refresh: __, ...page }: Snapshot) =>
  JSON.stringify(forOverview(page));

// What a page lists: the pull requests of each repository, and its tasks.
const listed = ({ prs, tasks }: Snapshot) =>
  new Set([
    ...prs.map((pr) => repositoryOf(pr.url)),
    ...tasks.map(({ id }) => (id.includes("#") ? id.split("#")[0] : "tasks")),
  ]);

// Whether a source failed, and a list that was kept is not there. After a restart, a source
// that fails has no older answer, so its list is empty.
function lacks(page: string, kept: () => Snapshot | undefined) {
  const next = JSON.parse(page) as Snapshot;
  const failed = [...taskServices(), ...codeServices()].some(
    ({ errors }) => next.errors[errors],
  );
  const before = failed && kept();
  if (!before) return false;
  const here = listed(next);
  return [...listed(before)].some((list) => !here.has(list));
}

// How often one page is written at most. It is also written when Ducky closes.
const writeEvery = 60_000;

export function keepPages(
  store: ReturnType<typeof openPages>,
  projects: () => { id: string; repository: string }[],
) {
  // What Ducky kept of projects that left it.
  function forgetLeft() {
    const linked = projects();
    const known = new Set(linked.map((p) => p.id));
    const repositories = new Set(linked.map((p) => p.repository.toLowerCase()));
    store.forget(store.keys().filter((k) => !known.has(k)));
    store.forgetLists(
      store
        .lists()
        .map((l) => l.projectId)
        .filter((id) => !known.has(id)),
    );
    store.forgetHealth(
      store
        .health()
        .map((h) => h.repository)
        .filter((name) => !repositories.has(name)),
    );
  }
  // What waits to be written.
  const waiting = new Map<string, { at: number; json(): string }>();
  const written = new Map<string, { at: number; text: string }>();
  // The page from before the restart. One from a version of Ducky that kept something
  // else does not fit any more.
  function saved(key: string) {
    try {
      const row = store.get(key);
      if (!row) return;
      const value = snapshot.safeParse(JSON.parse(row.text));
      if (value.success) return { value: value.data, ...row };
    } catch {
      return;
    }
  }
  function write(key: string) {
    const page = waiting.get(key);
    if (!page) return;
    waiting.delete(key);
    // The page works without what is kept for a restart.
    try {
      const text = page.json();
      if (written.get(key)?.text === text) return;
      // The next restart would show that list as empty.
      if (lacks(text, () => saved(key)?.value)) return;
      written.set(key, { at: Date.now(), text });
      store.save(key, text, page.at);
      forgetLeft();
    } catch {
      process.stderr.write("Ducky could not keep a page for a restart.\n");
    }
  }
  return {
    saved,
    // After each full refresh that a page can be shown.
    refreshed(key: string, json: () => string) {
      waiting.set(key, { at: Date.now(), json });
      if (Date.now() - (written.get(key)?.at ?? -Infinity) >= writeEvery)
        write(key);
    },
    // Before the store closes.
    flush() {
      for (const key of [...waiting.keys()]) write(key);
    },
  };
}
