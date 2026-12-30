// What a page gets of a snapshot, and the last one of each page, kept for a restart.
import { forOverview } from "../shared/history.ts";
import { snapshot, type Snapshot } from "../shared/schema/snapshot.ts";
import { type openPages } from "./storage/pages.ts";

// Without the page token and the state of the refresh, which each answer adds.
export const pageText = ({ csrf: _, refresh: __, ...page }: Snapshot) =>
  JSON.stringify(forOverview(page));

// How often one page is written at most. It is also written when Ducky closes.
const writeEvery = 60_000;

export function keepPages(
  store: ReturnType<typeof openPages>,
  projects: () => { id: string }[],
) {
  // What waits to be written.
  const waiting = new Map<string, { at: number; json(): string }>();
  const written = new Map<string, { at: number; text: string }>();
  function write(key: string) {
    const page = waiting.get(key);
    if (!page) return;
    waiting.delete(key);
    // The page works without what is kept for a restart.
    try {
      const text = page.json();
      if (written.get(key)?.text === text) return;
      written.set(key, { at: Date.now(), text });
      store.save(key, text, page.at);
      const known = new Set(projects().map((p) => p.id));
      store.forget(store.keys().filter((k) => !known.has(k)));
    } catch {
      process.stderr.write("Ducky could not keep a page for a restart.\n");
    }
  }
  return {
    // The page from before the restart. One from a version of Ducky that kept something
    // else does not fit any more.
    saved(key: string) {
      try {
        const row = store.get(key);
        if (!row) return;
        const value = snapshot.safeParse(JSON.parse(row.text));
        if (value.success) return { value: value.data, ...row };
      } catch {
        return;
      }
    },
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
