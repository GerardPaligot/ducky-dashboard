// What Ducky knows of the projects that the overview does not read, and the pull
// requests that a page asked for project by project.
import { useQueries, useQuery, keepPreviousData } from "@tanstack/react-query";
import {
  known,
  projectPulls,
  type Known,
  type ProjectPulls,
} from "../../shared/schema/known.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { hasCode } from "../../shared/tasks.ts";
import { read } from "./connection.ts";
import { inTurn } from "./each-project.ts";

type Extra = {
  counts?: Known["counts"];
  // When the list of each project was read, by project.
  listedAt?: Record<string, string>;
};

// The numbers and times that `withKnown` put on a snapshot.
export const extraOf = (data: Snapshot) => data as Snapshot & Extra;

// Asks again only when the overview says that something changed.
export const useKnown = (version?: string) =>
  useQuery({
    queryKey: ["known", version],
    enabled: version !== undefined,
    retry: false,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => read("/api/known", known, { signal }),
  }).data;

const added = <T>(own: T[], other: T[], keyOf: (item: T) => string) => {
  const has = new Set(own.map(keyOf));
  return [...own, ...other.filter((item) => !has.has(keyOf(item)))];
};

// The overview wins, because it was read for the tasks at work.
export function withKnown(data: Snapshot, found?: Known): Snapshot {
  if (!found) return data;
  const read = new Map(data.projects?.map((p) => [p.id, p]));
  const merged: Snapshot & Extra = {
    ...data,
    projects: added(
      found.projects.map((p) => read.get(p.id) ?? p),
      data.projects ?? [],
      (p) => p.id,
    ),
    sources: added(data.sources ?? [], found.sources, (s) => s.id),
    unavailable: data.unavailable ?? found.unavailable,
    tasks: added(
      data.tasks,
      found.lists.flatMap((list) => list.tasks),
      (t) => t.id,
    ),
    health: added(data.health ?? [], found.health, (h) =>
      h.repository.toLowerCase(),
    ),
    counts: found.counts,
    listedAt: Object.fromEntries(
      found.lists.map((list) => [list.projectId, list.readAt]),
    ),
  };
  return merged;
}

const codeProjects = (projects: LinkedProject[] = []) =>
  projects.filter((p) => hasCode(p) && !p.services.code.pausedAt);

export type PullsOfProject = {
  project: LinkedProject;
  data?: ProjectPulls;
  failed: boolean;
};

// With `enabled`, it asks each project. Without, it gives what a page already asked.
export function useProjectPulls(
  projects: LinkedProject[] | undefined,
  enabled: boolean,
): PullsOfProject[] {
  const asked = codeProjects(projects);
  const answers = useQueries({
    queries: asked.map(({ id }) => ({
      queryKey: ["pulls", id],
      enabled,
      retry: false,
      networkMode: "always" as const,
      refetchOnWindowFocus: false,
      queryFn: () =>
        inTurn(() =>
          read(`/api/projects/${encodeURIComponent(id)}/pulls`, projectPulls),
        ),
    })),
  });
  return asked.map((project, i) => ({
    project,
    data: answers[i].data,
    failed: answers[i].isError,
  }));
}

export function withPulls(data: Snapshot, answers: PullsOfProject[]): Snapshot {
  return {
    ...data,
    prs: added(
      data.prs,
      answers.flatMap((a) => a.data?.prs ?? []),
      (p) => p.url,
    ),
  };
}
