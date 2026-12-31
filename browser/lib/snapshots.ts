import { codeOf } from "../../services/index.ts";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { snapshot, type Snapshot } from "../../shared/schema/snapshot.ts";
import { gardenItem } from "../../shared/garden.ts";
import { healthOf } from "../../shared/health.ts";
import { withPaths } from "../../shared/history.ts";
import { lessonItem, needsDecision } from "../../shared/lessons.ts";
import { planItem } from "../../shared/plans.ts";
import { client } from "./client.ts";
import { clicks, useClicks } from "./clicking.ts";
import { clickOn } from "./clicks.ts";
import { read, readSnapshot, Refused, setChecking } from "./connection.ts";
import { Unreachable } from "./connection.ts";
import { designerOf } from "./designs.ts";
import { overviewOf, projectView } from "./held.ts";
import { useHistory, withHistory } from "./history.ts";
import { isGone, useTask } from "./task.ts";
import {
  agentEntry,
  branchEntry,
  busyTasks,
  designEntry,
  key,
  planEntry,
  prEntry,
  roadmapEntry,
  resultEntry,
  runEntry,
  taskEntry,
  type Entry,
} from "./work.ts";
import { compassEntry, compassNeed } from "./compass.ts";
import { gardenEntry, gardenHead, gardenHeads } from "./garden.ts";
import { lessonEntry } from "./lessonsWork.ts";
import { computerEntries, toolEntries } from "./missingTools.ts";
import { learn, receive, withLatest } from "./replace.ts";
import { useKnown, useProjectPulls, withKnown, withPulls } from "./known.ts";

const empty: Snapshot = {
  agents: [],
  prs: [],
  tasks: [],
  errors: {},
};

export const entriesOf = (data: Snapshot) => {
  const {
    agents,
    tasks,
    prs,
    plans,
    workflows,
    designs,
    completions,
    roadmaps,
    lessons,
    compass,
    health,
  } = data;
  return [
    ...toolEntries(data),
    ...computerEntries(data),
    ...agents.map(agentEntry),
    ...tasks.map(taskEntry),
    ...prs.map(prEntry),
    ...(plans?.list ?? []).map(planEntry),
    ...(workflows?.runs ?? []).map(runEntry),
    ...(designs ?? []).map(designEntry),
    ...(completions ?? []).map(resultEntry),
    ...(roadmaps ?? []).map(roadmapEntry),
    // The others have no card.
    ...(lessons?.list ?? []).filter(needsDecision).map(lessonEntry),
    ...(compass ?? []).filter(compassNeed).map(compassEntry),
    ...gardenHeads(data).map(gardenEntry),
    ...(health ?? []).map(branchEntry),
  ];
};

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

// What the answer of a project has of what `overviewOf` takes from the overview.
function ownParts(listed: Snapshot, projectId: string): Partial<Snapshot> {
  return Object.fromEntries(
    Object.entries(overviewOf(listed, listed.tasks, projectId)).filter(
      ([name, value]) =>
        value !== undefined && name !== "clicks" && name !== "health",
    ),
  );
}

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
export function useSnapshots(
  projectId?: string,
  taskId?: string,
  // What the open panel is about, when it is not the task of the address.
  opened = taskId,
) {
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
    async queryFn({ signal }) {
      const asked = clicks.asked();
      const answer = {
        ...withPaths(await readSnapshot(signal, now)),
        asked,
      };
      const kept = receive(client.getQueryData<Snapshot>(["snapshot"]), answer);
      learn(kept);
      return kept;
    },
  });
  const clicked = useClicks();
  const older = useHistory(opened, live.data?.refresh?.startedAt);
  const found = useKnown(live.data?.known);
  const overview = withKnown(
    withHistory(
      withLatest(live.data ? clicks.lay(live.data) : empty),
      older.data,
    ),
    found,
  );
  const data = withPulls(overview, useProjectPulls(overview.projects, false));
  // A finished workflow is short until its history is here.
  const reading = !!opened && older.isPending;
  const project = data.projects?.find((p) => p.id === projectId);
  const detail = useQuery<Snapshot>({
    queryKey: ["project", projectId],
    enabled: !!project,
    retry: false,
    refetchInterval: ({ state }) => (state.data ? nextRead(state.data) : 15000),
    async queryFn({ signal }) {
      const asked = clicks.asked();
      const answer = {
        ...withPaths(
          await read(
            "/api/projects/" +
              encodeURIComponent(project!.id) +
              (now ? "?now" : ""),
            snapshot,
            { signal },
          ),
        ),
        asked,
      };
      const key = ["project", projectId];
      const kept = receive(client.getQueryData<Snapshot>(key), answer);
      learn(kept);
      return kept;
    },
  });
  // Every answer that the page keeps can be the last one that lacks an action.
  useEffect(() => {
    if (live.data) clicks.arrived(live.data);
    clicks.cover(
      ["snapshot", "project"].flatMap((name) =>
        client
          .getQueriesData<Snapshot>({ queryKey: [name] })
          .flatMap(([, view]) => view ?? []),
      ),
    );
  }, [live.data, detail.data, clicked]);
  // The page of a project can be from before the restart when the overview is not.
  const checkingProject = !!project && !!detail.data?.refresh?.checking;
  useEffect(() => setChecking("project", checkingProject), [checkingProject]);
  // Both show the start and the end of an outage together.
  const outage = project?.outage?.reason;
  const shownOutage = detail.data?.projects?.[0]?.outage?.reason;
  useEffect(() => {
    if (detail.data && outage !== shownOutage) void detail.refetch();
  }, [live.dataUpdatedAt]);
  const listed = projectId
    ? withHistory(
        withLatest(
          project && !detail.isError && detail.data
            ? clicks.lay(detail.data)
            : empty,
        ),
        older.data,
      )
    : data;
  const own = listed.tasks.find((t) => t.id === taskId && !t.linkedOnly);
  const info = useTask(project, taskId, !!own);
  // The lists do not hold every task of a project, and this one was read alone. Its
  // agents come with the lists.
  const alone =
    own || isGone(info.error) || !detail.isSuccess
      ? undefined
      : info.data && withLatest({ ...empty, tasks: [info.data.task] }).tasks[0];
  const task = own ?? alone;
  const health =
    healthOf(project?.repository, listed) ??
    healthOf(project?.repository, data);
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
  const tasks = known.tasks.filter((t) => !t.linkedOnly);
  const checked: Snapshot =
    task && (info.isError || info.data?.partial)
      ? {
          ...known,
          errors: {
            [codeOf(project?.repository).errors]:
              "Some linked pull requests could not be checked.",
            ...known.errors,
          },
        }
      : known;
  const linked =
    task && info.data && withLatest({ ...empty, prs: info.data.prs }).prs;
  const onPage: Snapshot = !linked
    ? checked
    : {
        ...checked,
        tasks: checked.tasks.map((t) =>
          t.id === taskId
            ? { ...t, prUrls: linked.map((p) => p.url.toLowerCase()) }
            : t,
        ),
        // Those of the open task that no list has. The lists have the newest states.
        prs: [
          ...checked.prs,
          ...linked.filter((p) => !checked.prs.some((x) => x.url === p.url)),
        ],
      };
  // Not a copy of the overview, because `queue` takes another snapshot as the one of a
  // project.
  const shown = projectId ? onPage : data;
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
    // Whether the history of what is open is still read.
    reading,
    // Why it could not be read, when nothing of it is here.
    historyFailed:
      opened && older.isError && !older.data
        ? { error: older.error, retry: () => void older.refetch() }
        : undefined,
    // What is on screen is from before the restart of Ducky.
    checking: !!live.data?.refresh?.checking || checkingProject,
    // What the page shows is not known yet.
    loading:
      live.isPending ||
      (reading &&
        !!data.workflows?.runs.some(
          (r) => r.dismissed && r.taskId === opened,
        )) ||
      (!!project &&
        (detail.isPending ||
          (!!taskId && !task && !detail.isError && info.isPending))),
    // The tasks with a working agent.
    busy: busyTasks(data, known),
    // The latest state of an item, and the snapshot to show with it.
    locate(old: Entry) {
      // Until the project is read, the overview knows what needs the owner there.
      const isRead = !projectId || (!!detail.data && !detail.isError);
      const view = isRead ? shown : projectView(projectId, data);
      const here = findEntry(view, key(old));
      const everywhere = findEntry(data, key(old));
      // The overview knows every plan, workflow and design, so their panel is the
      // same everywhere.
      if (
        old.kind === "Plan" ||
        old.kind === "Workflow" ||
        old.kind === "Design" ||
        old.kind === "Result"
      )
        return {
          // It stays open while its history is read.
          entry: everywhere ?? (reading ? old : undefined),
          ...{ data, elsewhere: false },
        };
      // A stack can lead from a project to a pull request that only the
      // overview has.
      const elsewhere = !!projectId && !here && !!everywhere;
      if (elsewhere) return { entry: everywhere, data, elsewhere };
      // No list has a completed task, and the end of this one can still be read.
      const ended =
        old.kind === "Task" && !here
          ? data.completions?.findLast((c) => c.taskId === old.value.id)
          : undefined;
      return ended
        ? { entry: resultEntry(ended), data, elsewhere }
        : {
            // A new piece of work is in no list until its agent starts.
            entry: here ?? (clickOn([key(old)], shown) ? old : undefined),
            ...{ data: view, elsewhere },
          };
    },
    // The card that a notification or an old update names.
    card(item: string) {
      // The plan became an agent.
      const planned = data.designs?.find(
        (d) => d.builder && planItem(d.builder.requestId) === item,
      );
      const started =
        data.agents.find((a) => a.launchId && planItem(a.launchId) === item) ??
        (planned && designerOf(planned.builder!.requestId, data));
      // One that waits for its account has a notification, but no card.
      const lesson = data.lessons?.list.find(
        (l) => lessonItem(l.projectId) === item,
      );
      const look = data.garden?.looks.find(
        (l) => gardenItem(l.projectId) === item,
      );
      return (
        findEntry(data, item) ??
        (started && agentEntry(started)) ??
        (lesson && lessonEntry(lesson)) ??
        (look && gardenEntry(gardenHead(look.projectId, data)))
      );
    },
    // Reads what is on screen now, also when the page changed during a request.
    refresh: async (again = false) => {
      now = again;
      const reads = ["snapshot", "project", "pulls"].map((name) =>
        client.refetchQueries({ queryKey: [name], type: "active" }),
      );
      now = false;
      await Promise.all(reads);
    },
  };
}
