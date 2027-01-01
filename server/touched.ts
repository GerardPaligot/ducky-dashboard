// What a change touches, so that only that is read again.
import { repositoryOf } from "../shared/links.ts";
import { type Call, type Route } from "./route.ts";
import { type Stores } from "./storage/index.ts";

export type Touch =
  | { kind: "everything" }
  | { kind: "projects"; ids: string[] }
  // Only what Ducky stores. Nothing outside is read again.
  | { kind: "ducky" };

export const everything: Touch = { kind: "everything" };

export function union(touches: (Touch | undefined)[]): Touch | undefined {
  const found = touches.filter((t) => !!t);
  if (!found.length) return;
  if (found.some((t) => t.kind === "everything")) return everything;
  const ids = found.flatMap((t) => (t.kind === "projects" ? t.ids : []));
  return ids.length
    ? { kind: "projects", ids: [...new Set(ids)] }
    : { kind: "ducky" };
}

// The part that the page of one project shows.
export const touching =
  (id: string) =>
  (touch: Touch): Touch | undefined =>
    touch.kind !== "projects"
      ? touch
      : touch.ids.includes(id)
        ? { kind: "projects", ids: [id] }
        : undefined;

type Project = {
  id: string;
  sourceId: string;
  repository: string;
  name: string;
};

// What `touchOf` asks about the projects and the records of Ducky.
export interface Records {
  projects(): Project[];
  // The project of the run, launch, design or other record with this ID.
  projectOf(id: string): string | undefined;
}

// Those of the stores of Ducky.
export const recordsIn = (stores: Stores): Records => ({
  projects: () => stores.projects.list(),
  projectOf: (id) =>
    stores.projects.assignment(id)?.projectId ??
    [
      stores.workflows.runs(),
      stores.designs.latest(),
      stores.plans.list(),
      stores.roadmaps.list(),
      stores.splits.list(),
      stores.lessons.list(),
      stores.compass.proposals.list(),
      stores.compass.tests.list(),
      stores.garden.looks.list(),
      stores.garden.cleanups.list(),
      stores.ownBots.questions.open(),
      stores.ownBots.starts.open(),
    ]
      .flatMap((list): { id?: string; projectId?: string }[] => list)
      .find((record) => record.id === id)?.projectId,
});

// Projects with the same folder or repository show each other's work.
function together(found: Project[], all: Project[]): Touch {
  if (!found.length) return everything;
  const sources = new Set(found.map((p) => p.sourceId));
  const names = new Set(found.map((p) => p.repository.toLowerCase()));
  return {
    kind: "projects",
    ids: all
      .filter(
        (p) => sources.has(p.sourceId) || names.has(p.repository.toLowerCase()),
      )
      .map((p) => p.id),
  };
}

export function touchNames(name: string, records: Records): Touch {
  const all = records.projects();
  return together(
    all.filter((p) => p.name === name),
    all,
  );
}

const text = (value: unknown) =>
  typeof value === "string" ? value : undefined;

// What a change can make wrong. `everything` when nothing tells.
export function touchOf(
  route: Pick<Route, "touches" | "path">,
  call: Partial<Omit<Call, "remember">>,
  records: Records,
): Touch {
  if (route.touches) return { kind: route.touches };
  const all = records.projects();
  const value = (call.value ?? {}) as Record<string, unknown>;
  const withId = (...ids: (string | undefined)[]) =>
    all.filter((p) => ids.includes(p.id));
  const recordOf = (id: unknown) => {
    const known = text(id);
    return known ? records.projectOf(known) : undefined;
  };
  const {
    lead,
    check,
    block,
    design,
    review,
    fix,
    end,
    judge,
    compare,
    garden,
    choice,
    name,
    split,
    starter,
  } = call;
  const ofKey =
    lead?.projectId ??
    recordOf(
      check?.runId ??
        block?.runId ??
        review?.runId ??
        choice?.runId ??
        fix?.runId ??
        design?.designId ??
        end ??
        judge?.requestId ??
        compare?.requestId ??
        garden ??
        name ??
        split?.splitId ??
        starter,
    );
  const url = text(value.url);
  const found = [
    () => withId(text(value.projectId)),
    () =>
      route.path.startsWith("/api/projects/:id") ? withId(call.params?.id) : [],
    () => withId(ofKey),
    () => withId(recordOf(value.id)),
    () => {
      const repository = url && repositoryOf(url);
      return repository
        ? all.filter((p) => p.repository.toLowerCase() === repository)
        : [];
    },
  ];
  for (const find of found) {
    const projects = find();
    if (projects.length) return together(projects, all);
  }
  return everything;
}
