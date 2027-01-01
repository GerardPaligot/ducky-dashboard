import { cpSync } from "node:fs";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { withServices } from "../shared/services.ts";
import { sameSource } from "../shared/tasks.ts";
import { folder } from "../testing/folder.ts";
import { openProjects } from "./storage/projects.ts";

// For a test that is at its length limit and imports this file already.
export { newDatabase } from "../testing/database.ts";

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

// Puts projects in Ducky without the checks of a request. `folders.test.ts` tests these.
export function enable(dbPath: string, ...ids: string[]) {
  const store = openProjects(dbPath);
  ids.forEach(store.enable);
  store.close();
}

// Enables and links projects without the refreshes that each request of the page
// needs. `server.test.ts` checks these requests. As there, a linked project stays.
// Without `services`, a project has those that its tasks and its repository say.
export function link(
  dbPath: string,
  projects: (Omit<DuckyProject, "id" | "services"> &
    Partial<Pick<DuckyProject, "services">>)[],
) {
  enable(dbPath, ...projects.map((p) => p.sourceId));
  const store = openProjects(dbPath);
  const linked = projects.map((p): DuckyProject => {
    const known = store
      .all()
      .find((k) => k.sourceId === p.sourceId && sameSource(k.tasks, p.tasks));
    const project = known ?? {
      id: crypto.randomUUID(),
      ...withServices(p, p.services),
    };
    if (!known) store.save(project);
    return project;
  });
  store.close();
  return linked;
}
