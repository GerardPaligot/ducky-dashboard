// The last lists of each project and the last state of each default branch, kept so that
// Ducky can show and check them without a read.
import { type Assignment } from "../shared/schema/launch.ts";
import { z } from "zod";
import { health, type Health } from "../shared/schema/health.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { task, type Task } from "../shared/schema/tasks.ts";
import { listKey } from "../shared/tasks.ts";
import { type Stores } from "./storage/index.ts";

// One from a version of Ducky that kept something else does not fit any more.
function parsed<T>(schema: z.ZodType<T>, text: string): T | undefined {
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return;
  }
}

const tasks = z.array(task);

export type Known<T> = { value: T; at: number };

export const lastLists = ({ pages }: Pick<Stores, "pages">) =>
  new Map(
    pages.lists().flatMap(({ projectId, at, text }) => {
      const value = parsed(tasks, text);
      return value ? [[projectId, { value, at }] as const] : [];
    }),
  );

export const saveList = (
  { pages }: Pick<Stores, "pages">,
  projectId: string,
  list: Task[],
  at = Date.now(),
) => pages.saveList(projectId, JSON.stringify(list), at);

// The open tasks of the owner, from a list that was read in full, with the time of that
// read. Each read of the list of a project saves it here, so the list means one thing.
export function saveOwned(
  stores: Pick<Stores, "pages">,
  { id, services }: LinkedProject,
  tasks: Task[],
  owned: string[] | undefined,
  at: number | undefined,
) {
  if (!owned || services.tasks.pausedAt) return;
  const ids = new Set(owned);
  const list = tasks.filter((t) => ids.has(t.id) && !t.completed);
  saveList(stores, id, list, at);
}

// Once, so that Up next works right after an update: the saved overview has the lists.
export function fillLists(
  stores: Pick<Stores, "pages" | "projects">,
  overview?: Snapshot,
) {
  if (!overview?.taskLists || stores.pages.lists().length) return;
  for (const project of stores.projects.list()) {
    const listed = overview.taskLists[listKey(project)];
    if (listed)
      saveList(
        stores,
        project.id,
        overview.tasks.filter((t) => listed.includes(t.id)),
      );
  }
}

// By repository, in lower case.
export const lastHealth = ({ pages }: Pick<Stores, "pages">) =>
  new Map(
    pages.health().flatMap(({ repository, text, at, decidedAt }) => {
      const value = parsed<Health>(health, text);
      return value ? [[repository, { value, at, decidedAt }] as const] : [];
    }),
  );

export const saveHealth = ({ pages }: Pick<Stores, "pages">, value: Health) =>
  pages.saveHealth(value.repository, JSON.stringify(value), Date.now());

// The branches that a read asked about in the last minutes, which only a decision does
// for a project that is not open.
const lately = 3 * 60_000;

export const decidedLately = (stores: Pick<Stores, "pages">) =>
  [...lastHealth(stores).values()].flatMap(({ value, decidedAt }) =>
    decidedAt && Date.now() - decidedAt < lately ? [value] : [],
  );

// The launches that repair a default branch which was still red at the last read.
export function repairingNow(stores: Pick<Stores, "pages" | "projects">) {
  const health = lastHealth(stores);
  const red = new Set(
    stores.projects.list().flatMap(({ id, repository }) => {
      const kind = health.get(repository.toLowerCase())?.value.state.kind;
      return kind === "broken" || kind === "untested" ? [id] : [];
    }),
  );
  return (launch: Pick<Assignment, "projectId" | "repair">) =>
    !!launch.repair && red.has(launch.projectId);
}
