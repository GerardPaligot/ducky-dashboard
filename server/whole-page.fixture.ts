// What the whole page shows: the tasks at work, and each project as its own page has it.
import { withPaths } from "../shared/history.ts";
import { type Known } from "../shared/schema/known.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { openProjects } from "./storage/projects.ts";
import { withServices } from "../shared/services.ts";

function union<T>(key: (item: T) => string, lists: (T[] | undefined)[]) {
  const found = new Map<string, T>();
  for (const item of lists.flatMap((list) => list ?? []))
    if (!found.has(key(item))) found.set(key(item), item);
  return [...found.values()];
}

export async function wholePage(
  answer: (route: string) => Promise<Snapshot>,
  dbPath: string,
): Promise<Snapshot> {
  const get = async (route: string) => {
    const found = await answer(route);
    return found.agents ? withPaths(found) : found;
  };
  const data = await get("snapshot");
  const store = openProjects(dbPath);
  const ids = store.list().map((p) => p.id);
  store.close();
  const answers = await Promise.all(ids.map((id) => get("projects/" + id)));
  // One that cannot be shown answers with its reason only.
  const pages = answers.filter((page) => !!page.agents);
  const all = [...pages, data];
  // What has nothing at work is only here.
  const known = (await answer("known")) as unknown as Known;
  const projects = union(
    (p) => p.id,
    [...all.map((a) => a.projects), known.projects],
  );
  const order = (id: string) => ids.indexOf(id);
  return {
    ...data,
    projects: projects.sort((a, b) => order(a.id) - order(b.id)),
    sources: union((s) => s.id, [...all.map((a) => a.sources), known.sources]),
    tasks: union(
      (t) => t.id,
      all.map((a) => a.tasks),
    ),
    prs: union(
      (p) => p.url,
      all.map((a) => a.prs),
    ),
    // The snapshot is the later word on an agent.
    agents: union(
      (a) => a.id,
      [data, ...pages].map((a) => a.agents),
    ),
    assignments: union(
      (a) => a.requestId,
      all.map((a) => a.assignments),
    ),
    // What a project learned that asks nothing of the owner is only on its page.
    ...(data.garden && {
      garden: {
        looks: union(
          (l) => l.id,
          all.map((a) => a.garden?.looks),
        ),
        cleanups: union(
          (c) => c.id,
          all.map((a) => a.garden?.cleanups),
        ),
        starts: union(
          (s) => s.projectId,
          all.map((a) => a.garden?.starts),
        ),
      },
    }),
    ...(data.lessons && {
      lessons: {
        list: union(
          (l) => l.projectId,
          all.map((a) => a.lessons?.list),
        ),
        weekly: union(
          (id) => id,
          all.map((a) => a.lessons?.weekly),
        ),
      },
    }),
    ...(data.compass && {
      compass: union(
        (c) => c.projectId,
        all.map((a) => a.compass),
      ),
    }),
    taskLists: Object.assign({}, ...all.map((a) => a.taskLists).reverse()),
    errors: Object.assign({}, ...all.map((a) => a.errors)),
  };
}

// The read of a test: "snapshot" stands for the whole page, and other routes for their own.
export function pagesOf(base: string, dbPath: string) {
  const answer = async (route: string): Promise<Snapshot> => {
    const found = await (await fetch(base + "/api/" + route)).json();
    return found.agents ? withPaths(found) : found;
  };
  // As any answer of a test, which its assertions narrow.
  return (route = "snapshot"): Promise<any> =>
    route === "snapshot" ? wholePage(answer, dbPath) : answer(route);
}

// The same for a test that reads the responses.
export const responsesOf =
  (origin: string, dbPath: string) =>
  async (url = "/api/snapshot") =>
    url === "/api/snapshot"
      ? Response.json(await pagesOf(origin, dbPath)())
      : fetch(origin + url);

// A linked project of `example/app`, without a tool. Its ID is one that an address can name.
export function linkProject(dbPath: string): string {
  const store = openProjects(dbPath);
  const project = {
    ...{ id: "abc", name: "App", repository: "example/app" },
    ...{ sourceId: "app", workspaceId: "app", workspaceName: "app" },
  };
  store.save(withServices({ ...project, tasks: { tracker: "github" } }));
  store.enable(project.sourceId);
  store.close();
  return project.id;
}

// Opens the page of each project, with all of it read again.
export async function openPages(
  get: (route?: string) => Promise<Snapshot>,
): Promise<void> {
  for (const { id } of (await get()).projects ?? [])
    await get(`projects/${id}?now`);
}
