import { healthOf } from "../health.ts";
import { added } from "./known.ts";
import { repositoryOf } from "../links.ts";
import { type PR } from "../schema/pulls.ts";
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
    refusals,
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
    refusals: refusals?.filter(isOwn),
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

// What the page of a project says needs the owner: what the overview holds of it, which is
// the newest, and then what only its own page read.
export function heldAndRead(
  projectId: string,
  overview: Snapshot,
  page: Snapshot,
) {
  const view = projectView(projectId, overview);
  return {
    ...view,
    agents: added(view.agents, page.agents, (a) => a.id),
    prs: added(view.prs, page.prs, (p) => p.url),
    tasks: added(view.tasks, page.tasks, (t) => t.id),
  };
}

const asksReview = (pr: PR) => !!pr.reviewRequestedFromMe && !pr.mine;

// A project as its own page shows it, for what needs the owner there. Without the page,
// which has more, so that every place says the same.
export function projectView(projectId: string, data: Snapshot): Snapshot {
  const own = data.held?.find((h) => h.projectId === projectId);
  const repository = data.projects
    ?.find((p) => p.id === projectId)
    ?.repository.toLowerCase();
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
    prs: [
      ...(own?.prs ?? []).flatMap((url) =>
        find([...others.prs, ...data.prs], (p) => p.url === url),
      ),
      // A review that somebody asks from the owner needs them, also in a project with
      // nothing at work.
      ...data.prs.filter(
        (pr) =>
          asksReview(pr) &&
          !own?.prs.includes(pr.url) &&
          repositoryOf(pr.url) === repository,
      ),
    ],
    errors: data.errors,
  };
}
