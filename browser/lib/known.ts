// Asks for what Ducky knows of the projects that the overview does not read, and for
// pull requests project by project.
export { extraOf, withKnown } from "../../shared/state/known.ts";
import { useQueries, useQuery, keepPreviousData } from "@tanstack/react-query";
import {
  known,
  projectPulls,
  type ProjectPulls,
} from "../../shared/schema/known.ts";
import { added } from "../../shared/state/known.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { hasCode } from "../../shared/tasks.ts";
import { client } from "./client.ts";
import { read } from "./connection.ts";
import { inTurn } from "./each-project.ts";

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

const codeProjects = (projects: LinkedProject[] = []) =>
  projects.filter((p) => hasCode(p) && !p.services.code.pausedAt);

export type PullsOfProject = {
  project: LinkedProject;
  data?: ProjectPulls;
  failed: boolean;
};

const pullsQuery = (id: string) => ({
  queryKey: ["pulls", id],
  retry: false,
  queryFn: () =>
    inTurn(() =>
      read(`/api/projects/${encodeURIComponent(id)}/pulls`, projectPulls),
    ),
});

// With `enabled`, it asks each project. Without, it gives what a page already asked.
export function useProjectPulls(
  projects: LinkedProject[] | undefined,
  enabled: boolean,
): PullsOfProject[] {
  const asked = codeProjects(projects);
  const answers = useQueries({
    queries: asked.map(({ id }) => ({
      ...pullsQuery(id),
      enabled,
      networkMode: "always" as const,
      refetchOnWindowFocus: false,
    })),
  });
  return asked.map((project, i) => ({
    project,
    data: answers[i].data,
    failed: answers[i].isError,
  }));
}

// A notification can name a pull request of an open project that no task at work has, such
// as "owner/name#7". Only the list of its project has it.
export async function readNamedPull(
  item: string,
  projects: LinkedProject[] = [],
) {
  const [, repository, number] = item.match(/^([^:#]+\/[^:#]+)#(\d+)$/) ?? [];
  const project = codeProjects(projects).find(
    (p) => p.repository.toLowerCase() === repository?.toLowerCase(),
  );
  if (!project) return;
  // In the cache of the lists, so that the dialog finds it in the data of the page.
  const { prs } = await client.fetchQuery(pullsQuery(project.id));
  return prs.find((p) => p.number === Number(number));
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
