import { cpSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { sameSource } from "../shared/tasks.ts";
import { openProjects } from "./storage/projects.ts";

export const folder = (name: string) =>
  realpathSync(mkdtempSync(join(tmpdir(), "ducky-" + name + "-")));

// Builds a folder once for each test file, then copies it for each test. Copying a
// repository starts no Git process.
export function prepared(name: string, build: (path: string) => void) {
  let first: string | undefined;
  return () => {
    if (!first) {
      const path = folder(name);
      build(path);
      first = path;
    }
    const copy = folder(name);
    cpSync(first, copy, { recursive: true, preserveTimestamps: true });
    return copy;
  };
}

// Enables and links projects without the refreshes that each request of the page
// needs. `server.test.ts` checks these requests. As there, a linked project stays.
export function link(dbPath: string, projects: Omit<DuckyProject, "id">[]) {
  const store = openProjects(dbPath);
  const ids = projects.map((p) => p.sourceId);
  store.select(ids, ids);
  const linked = projects.map((p): DuckyProject => {
    const known = store
      .all()
      .find((k) => k.sourceId === p.sourceId && sameSource(k.tasks, p.tasks));
    const project = known ?? { id: crypto.randomUUID(), ...p };
    if (!known) store.save(project);
    return project;
  });
  store.close();
  return linked;
}
