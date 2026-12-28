import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { snapshot, type Snapshot } from "../../shared/schema/snapshot.ts";
import { healthOf } from "../../shared/health.ts";
import { lessonItem, needsDecision } from "../../shared/lessons.ts";
import { planItem } from "../../shared/plans.ts";
import { client } from "./client.ts";
import { read, readSnapshot, Refused, Unreachable } from "./connection.ts";
import { useStarred } from "./stars.ts";
import { isGone, useTask } from "./task.ts";
import {
  agentEntry,
  branchEntry,
  busyTasks,
  designEntry,
  issueEntry,
  key,
  lessonEntry,
  planEntry,
  prEntry,
  roadmapEntry,
  runEntry,
  taskEntry,
  type Entry,
} from "./work.ts";

const empty: Snapshot = {
  agents: [],
  prs: [],
  tasks: [],
  issues: [],
  errors: {},
};

export const entriesOf = ({
  agents,
  tasks,
  prs,
  issues,
  plans,
  workflows,
  designs,
  roadmaps,
  lessons,
  health,
}: Snapshot) => [
  ...agents.map(agentEntry),
  ...tasks.map(taskEntry),
  ...prs.map(prEntry),
  ...issues.map(issueEntry),
  ...(plans?.list ?? []).map(planEntry),
  ...(workflows?.runs ?? []).map(runEntry),
  ...(designs ?? []).map(designEntry),
  ...(roadmaps ?? []).map(roadmapEntry),
  // The others have no card.
  ...(lessons?.list ?? []).filter(needsDecision).map(lessonEntry),
  ...(health ?? []).map(branchEntry),
];

// Ducky starts a refresh 14 seconds after the last one. This asks for its result as
// soon as it can be there.
const nextRead = ({ refresh }: Snapshot) =>
  !refresh
    ? 15000
    : refresh.running
      ? 1500
      : Math.max(1500, 15000 - refresh.age);

type Read = { data?: Snapshot; dataUpdatedAt: number };

// When Ducky read what an answer holds.
const readTime = ({ data, dataUpdatedAt }: Read) =>
  dataUpdatedAt - (data?.refresh?.age ?? 0);

// A project where nothing happened can have older pull requests.
const oldestTime = (read: Read) =>
  Math.min(
    readTime(read),
    read.data?.pullsReadAt ? Date.parse(read.data.pullsReadAt) : Infinity,
  );

// The owner asked for a new refresh.
let now = false;

const findEntry = (data: Snapshot, item: string) =>
  entriesOf(data).find((entry) => key(entry) === item);

function whyMissing(noProject: boolean, error: Error | null) {
  // The page behind says why.
  if (noProject) return { title: "Project unavailable" };
  const refused = error instanceof Refused ? error : undefined;
  return {
    title: isGone(error) ? "Task unavailable" : "Could not read this task",
    reason: refused?.message ?? "Ducky did not answer.",
  };
}

export type Snapshots = ReturnType<typeof useSnapshots>;

// Reads the overview, and the project and the task on screen.
export function useSnapshots(projectId?: string, taskId?: string) {
  const live = useQuery<Snapshot>({
    queryKey: ["snapshot"],
    retry: false,
    // The form of a plan uses it too, and the page already keeps it up to date.
    refetchOnMount: false,
    refetchInterval: (query) =>
      query.state.error instanceof Unreachable
        ? 5000
        : query.state.data
          ? nextRead(query.state.data)
          : 15000,
    // Report a lost network instead of pausing on old data.
    networkMode: "always",
    queryFn: ({ signal }) => readSnapshot(signal, now),
  });
  const starred = useStarred(live.data?.starred);
  const data: Snapshot = { ...(live.data ?? empty), starred };
  const project = data.projects?.find((p) => p.id === projectId);
  const detail = useQuery<Snapshot>({
    queryKey: ["project", projectId],
    enabled: !!project,
    retry: false,
    refetchInterval: ({ state }) => (state.data ? nextRead(state.data) : 15000),
    queryFn: ({ signal }) =>
      read(
        "/api/projects/" +
          encodeURIComponent(project!.id) +
          (now ? "?now" : ""),
        snapshot,
        { signal },
      ),
  });
  // Both show the start and the end of an outage together.
  const outage = project?.outage?.reason;
  const shownOutage = detail.data?.projects?.[0]?.outage?.reason;
  useEffect(() => {
    if (detail.data && outage !== shownOutage) void detail.refetch();
  }, [live.dataUpdatedAt]);
  const listed = projectId
    ? (project && !detail.isError && detail.data) || empty
    : data;
  const own = listed.tasks.find((t) => t.id === taskId && !t.linkedOnly);
  const info = useTask(project, taskId, !!own);
  // The lists do not hold every task of a project, and this one was read alone. Its
  // agents come with the lists.
  const alone =
    own || isGone(info.error) || !detail.isSuccess
      ? undefined
      : info.data?.task;
  const task = own ?? alone;
  const isHere = (item: { projectId: string; taskId?: string }) =>
    !projectId ||
    item.projectId === projectId ||
    listed.tasks.some((t) => t.id === item.taskId);
  const health = healthOf(project?.repository, data);
  // Only the overview knows every agent of a worktree or a pull request.
  const known: Snapshot = {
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
    publications: data.publications,
    findings: data.findings,
    fixes: data.fixes,
    overlaps: data.overlaps,
    health: projectId ? [health ?? []].flat() : data.health,
    plans: data.plans && {
      ...data.plans,
      list: data.plans.list.filter(
        ({ request }) => !projectId || request.projectId === projectId,
      ),
    },
    workflows: data.workflows && {
      ...data.workflows,
      runs: data.workflows.runs.filter(isHere),
    },
    designs: data.designs?.filter(isHere),
    roadmaps: data.roadmaps?.filter(
      (r) => !projectId || r.projectId === projectId,
    ),
    lessons: data.lessons && {
      ...data.lessons,
      list: data.lessons.list.filter(
        (l) => !projectId || l.projectId === projectId,
      ),
    },
    agents: listed.agents.map((a) => {
      const latest = data.agents.find((b) => b.id === a.id);
      if (!latest) return a;
      // Read together, so that they agree.
      const { status, unread, updatedAt } = latest;
      const { progress, unpushed, unsent, cleared, chat } = latest;
      return {
        ...a,
        status,
        unread,
        updatedAt,
        progress,
        unpushed,
        unsent,
        cleared,
        chat,
      };
    }),
  };
  const tasks = known.tasks.filter((t) => !t.linkedOnly);
  const checked: Snapshot =
    task && (info.isError || info.data?.partial)
      ? {
          ...known,
          errors: {
            github: "Some linked pull requests could not be checked.",
            ...known.errors,
          },
        }
      : known;
  const linked = task && info.data?.prs;
  const shown: Snapshot = !linked
    ? checked
    : {
        ...checked,
        tasks: checked.tasks.map((t) =>
          t.id === taskId
            ? { ...t, prUrls: linked.map((p) => p.url.toLowerCase()) }
            : t,
        ),
        prs: [
          ...checked.prs.map(
            (p) => linked.find((x) => x.number === p.number) ?? p,
          ),
          ...linked.filter(
            (p) => !checked.prs.some((x) => x.number === p.number),
          ),
        ],
      };
  return {
    live,
    detail,
    // The overview, which knows every project.
    data,
    // When it was read.
    readAt: readTime(live),
    // When the oldest part of the page on screen was read.
    oldest:
      project && detail.data
        ? Math.min(readTime(live), oldestTime(detail))
        : readTime(live),
    // What the page on screen shows: a project with the pull requests of its
    // open task, or the overview.
    shown,
    projectId,
    // The project on screen, its own tasks and the open one.
    project,
    tasks,
    task,
    // Why the open task cannot be shown.
    missing: whyMissing(!project && !!live.data, detail.error ?? info.error),
    // Every pull request, because a project can lack some of a stack.
    pulls: [
      ...shown.prs,
      ...data.prs.filter((p) => !shown.prs.some((x) => x.url === p.url)),
    ],
    // What the page shows is not known yet.
    loading:
      live.isPending ||
      (!!project &&
        (detail.isPending ||
          (!!taskId && !task && !detail.isError && info.isPending))),
    // The tasks with a working agent.
    busy: busyTasks(data, known),
    // The latest state of an item, and the snapshot to show with it.
    locate(old: Entry) {
      const here = findEntry(shown, key(old));
      const everywhere = findEntry(data, key(old));
      // The overview knows every plan, workflow and design, so their panel is the
      // same everywhere.
      if (
        old.kind === "Plan" ||
        old.kind === "Workflow" ||
        old.kind === "Design"
      )
        return { entry: everywhere, data, elsewhere: false };
      // A stack can lead from a project to a pull request that only the
      // overview has.
      const elsewhere = !!projectId && !here && !!everywhere;
      return elsewhere
        ? { entry: everywhere, data, elsewhere }
        : { entry: here, data: shown, elsewhere };
    },
    // The card that a notification or an old update names.
    card(item: string) {
      // The plan became an agent.
      const started = data.agents.find(
        (a) => a.launchId && planItem(a.launchId) === item,
      );
      // One that waits for its account has a notification, but no card.
      const lesson = data.lessons?.list.find(
        (l) => lessonItem(l.projectId) === item,
      );
      return (
        findEntry(data, item) ??
        (started && agentEntry(started)) ??
        (lesson && lessonEntry(lesson))
      );
    },
    // Reads what is on screen now, also when the page changed during a request.
    refresh: async (again = false) => {
      now = again;
      const reads = ["snapshot", "project"].map((name) =>
        client.refetchQueries({ queryKey: [name], type: "active" }),
      );
      now = false;
      await Promise.all(reads);
    },
  };
}
