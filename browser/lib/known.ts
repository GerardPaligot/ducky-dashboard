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
  error?: Error | null;
  retry?: () => void;
};

// Set while a click on Refresh asks, so that Ducky reads again.
let anew = false;

export function askAnew(ask: () => void) {
  anew = true;
  ask();
  anew = false;
}

const pullsQuery = (id: string) => ({
  queryKey: ["pulls", id],
  retry: false,
  queryFn: () => {
    const path = `/api/projects/${encodeURIComponent(id)}/pulls`;
    const address = path + (anew ? "?now" : "");
    return inTurn(() => read(address, projectPulls));
  },
});

// An older list comes at once, while Ducky reads the new one. The page then asks a few
// times for it.
const old = 2 * 60_000;

export const askAgain = (data?: ProjectPulls, answers = 0) =>
  !!data?.readAt &&
  !data.problem &&
  answers < 4 &&
  Date.now() - Date.parse(data.readAt) > old
    ? 3000
    : false;

// Those that a notification named, which the page keeps outside the lists.
const named = new Set<string>();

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
      refetchInterval: ({
        state,
      }: {
        state: { data?: ProjectPulls; dataUpdateCount: number };
      }) => enabled && askAgain(state.data, state.dataUpdateCount),
    })),
  });
  return asked.map((project, i) => ({
    project,
    data: answers[i].data,
    failed: answers[i].isError,
    error: answers[i].error,
    retry: () => void answers[i].refetch(),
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
  const found = prs.find((p) => p.number === Number(number));
  if (found) named.add(found.url);
  return found;
}

// With `listing`, on a page of the lists. Elsewhere nothing renews them, and an old one
// would count a review that was given, so only a named one stays.
export function withPulls(
  data: Snapshot,
  answers: PullsOfProject[],
  listing: boolean,
): Snapshot {
  const prs = answers.flatMap((a) => a.data?.prs ?? []);
  return {
    ...data,
    prs: added(
      data.prs,
      listing ? prs : prs.filter((p) => named.has(p.url)),
      (p) => p.url,
    ),
  };
}
