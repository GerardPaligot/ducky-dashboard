import { healthOf } from "../health.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Task } from "../schema/tasks.ts";

// What only the overview knows about a project, or about everything without one. A workflow,
// a design or a result is also in the other projects that have its task.
export function overviewOf(
  data: Snapshot,
  tasks: Task[],
  projectId?: string,
): Partial<Snapshot> {
  const isOwn = (item: { projectId: string }) =>
    !projectId || item.projectId === projectId;
  const isHere = (item: { projectId: string; taskId?: string }) =>
    isOwn(item) || tasks.some((t) => t.id === item.taskId);
  const project = data.projects?.find((p) => p.id === projectId);
  const { completions, designs, findings, fixes, held, lessons, overlaps } =
    data;
  const {
    compass,
    garden,
    ownBots,
    plans,
    publications,
    roadmaps,
    splits,
    workflows,
  } = data;
  return {
    ...{ clicks: data.clicks, findings, fixes, overlaps, publications },
    ...{ checkouts: data.checkouts, computers: data.computers },
    outside: data.outside,
    health: projectId
      ? [healthOf(project?.repository, data) ?? []].flat()
      : data.health,
    held: held?.filter(isOwn),
    plans: plans && {
      ...plans,
      list: plans.list.filter(({ request }) => isOwn(request)),
    },
    workflows: workflows && {
      ...workflows,
      runs: workflows.runs.filter(isHere),
    },
    completions: completions?.filter(isHere),
    designs: designs?.filter(isHere),
    roadmaps: roadmaps?.filter(isOwn),
    splits: splits?.filter(isHere),
    taskEnds: data.taskEnds?.filter(isHere),
    compass: compass?.filter(isOwn),
    garden: garden && {
      looks: garden.looks.filter(isOwn),
      cleanups: garden.cleanups.filter(isOwn),
      starts: garden.starts.filter(isOwn),
    },
    ownBots: ownBots && {
      ...ownBots,
      waiting: ownBots.waiting.filter(isOwn),
      failed: ownBots.failed.filter(isOwn),
    },
    lessons: lessons && {
      ...lessons,
      list: lessons.list.filter(isOwn),
      team: lessons.team?.filter(
        (l) => !projectId || l.projectIds.includes(projectId),
      ),
    },
  };
}

// A project as its own page shows it, for what needs the owner there. Without the page,
// which has more, so that every place says the same.
export function projectView(projectId: string, data: Snapshot): Snapshot {
  const own = data.held?.find((h) => h.projectId === projectId);
  const { others = { prs: [], tasks: [] } } = own ?? {};
  const find = <T extends object>(list: T[], is: (item: T) => boolean) =>
    list.find(is) ?? [];
  const tasks = (own?.tasks ?? []).flatMap(({ id }) =>
    find([...others.tasks, ...data.tasks], (t) => t.id === id),
  );
  return {
    ...overviewOf(data, tasks, projectId),
    held: undefined,
    projects: data.projects?.filter((p) => p.id === projectId),
    agents: (own?.agents ?? []).flatMap((id) =>
      find(data.agents, (a) => a.id === id),
    ),
    assignments: data.assignments?.filter((a) => a.projectId === projectId),
    tasks,
    prs: (own?.prs ?? [])
      .flatMap((url) =>
        find([...others.prs, ...data.prs], (p) => p.url === url),
      )
      // Reviews says it, and not the page of a project.
      .map((pr) => ({ ...pr, reviewRequestedFromMe: false })),
    errors: data.errors,
  };
}
