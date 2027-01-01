// How the overview, a project and the history become one view. The page and the service
// both build it here.
import { healthOf } from "../health.ts";
import { type History } from "../schema/history.ts";
import { type LinkedProject } from "../schema/projects.ts";
import { type PR } from "../schema/pulls.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Task } from "../schema/tasks.ts";
import { overviewOf } from "./held.ts";

// The list with those of the history that it lacks, and `replace` for the others.
function added<T>(
  list: T[],
  more: T[],
  key: (item: T) => string,
  replace: (item: T, whole: T) => T,
) {
  const whole = new Map(more.map((item) => [key(item), item]));
  const known = new Set(list.map(key));
  return [
    ...list.map((item) => {
      const found = whole.get(key(item));
      return found ? replace(item, found) : item;
    }),
    ...more.filter((item) => !known.has(key(item))),
  ];
}

export function withHistory(data: Snapshot, found?: History): Snapshot {
  if (!found) return data;
  return {
    ...data,
    workflows: {
      ...(data.workflows ?? { saved: [] }),
      runs: added(
        data.workflows?.runs ?? [],
        found.runs,
        (run) => run.id,
        // A dismissed one is short in the overview. Another one only lacks reports.
        (run, whole) =>
          run.dismissed ? whole : { ...run, reports: whole.reports },
      ),
    },
    designs: added(
      data.designs ?? [],
      found.designs,
      (design) => design.id,
      (design) => design,
    ),
    assignments: added(
      data.assignments ?? [],
      found.assignments,
      (launch) => launch.requestId,
      (_, whole) => whole,
    ),
  };
}

// The snapshot with the newest state of each pull request and task, also of what only
// `held` has.
export const newestIn = (
  data: Snapshot,
  pulls: (list: PR[]) => PR[],
  tasks: (list: Task[]) => Task[],
): Snapshot => ({
  ...data,
  prs: pulls(data.prs),
  tasks: tasks(data.tasks),
  held: data.held?.map((h) => ({
    ...h,
    others: { prs: pulls(h.others.prs), tasks: tasks(h.others.tasks) },
  })),
});

// Every pull request, because a project can lack some of a stack. Those of the view first.
export const pullsIn = (view: Snapshot, data: Snapshot): PR[] => [
  ...view.prs,
  ...data.prs.filter((p) => !view.prs.some((x) => x.url === p.url)),
];

// What the answer of a project has of what `overviewOf` takes from the overview.
function ownParts(listed: Snapshot, projectId: string): Partial<Snapshot> {
  return Object.fromEntries(
    Object.entries(overviewOf(listed, listed.tasks, projectId)).filter(
      ([name, value]) =>
        value !== undefined && name !== "clicks" && name !== "health",
    ),
  );
}

// The overview reads no list of a project, so its page says when each service of the
// tasks and of the code was read, and why not. A pause is the one of the overview.
export function withReads(
  project?: LinkedProject,
  read?: LinkedProject,
): LinkedProject | undefined {
  if (!project?.uses || read?.id !== project.id) return project;
  return {
    ...project,
    uses: project.uses.map((use) => {
      const own = read.uses?.find(
        (u) => u.role === use.role && u.id === use.id,
      );
      if (!own || use.pausedAt || use.role === "agents") return use;
      const { readAt, problem, limited } = own;
      return { ...use, readAt, problem, limited };
    }),
  };
}

// The view of a project: `listed` is what its own page reads, and `data` the overview.
// `alone` is the open task, when `listed` lacks it. Without a project, `listed` is the
// overview too.
export function pageOf(
  data: Snapshot,
  listed: Snapshot,
  projectId?: string,
  alone?: Task,
): Snapshot {
  const project = data.projects?.find((p) => p.id === projectId);
  const health =
    healthOf(project?.repository, listed) ??
    healthOf(project?.repository, data);
  // Only the overview knows every agent of a worktree or a pull request.
  return {
    ...listed,
    // Without a health, the page would look as if the branch passed.
    errors:
      projectId && !health && data.errors.health
        ? { ...listed.errors, health: data.errors.health }
        : listed.errors,
    // Not one of the list on the page, like any task that only an agent brings.
    tasks: alone
      ? [
          ...listed.tasks.filter((t) => t.id !== alone.id),
          { ...alone, linkedOnly: true },
        ]
      : listed.tasks,
    ...overviewOf(data, listed.tasks, projectId),
    // The answer of the project is read for its page, so it wins.
    ...(projectId && ownParts(listed, projectId)),
    // Each of the two answers can be the older one.
    clicks: [
      ...(data.clicks ?? []),
      ...(listed.clicks ?? []).filter(
        (c) => !data.clicks?.some(({ id }) => id === c.id),
      ),
    ],
    // Its workflows come from the overview, so their launches do too.
    ...(projectId && {
      assignments: [
        ...(listed.assignments ?? []),
        ...(data.assignments ?? []).filter(
          (a) =>
            a.projectId === projectId &&
            !listed.assignments?.some((b) => b.requestId === a.requestId),
        ),
      ],
    }),
    agents: listed.agents.map((a) => {
      const latest = data.agents.find((b) => b.id === a.id);
      if (!latest) return a;
      // Read together, so that they agree.
      const { asksInTask, status, unread, updatedAt } = latest;
      const { progress, unpushed, unsent, cleared, chat, talk } = latest;
      return {
        ...a,
        asksInTask,
        status,
        unread,
        updatedAt,
        progress,
        unpushed,
        unsent,
        cleared,
        chat,
        talk,
      };
    }),
  };
}
