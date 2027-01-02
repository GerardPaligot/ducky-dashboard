// From what is saved to the three answers of the service, with the rules of the page. The
// service and the demo both use this, and nothing here reads a source.
import { orchestratorNames } from "../schema/tools.ts";
import { type History } from "../schema/history.ts";
import { type LinkedProject } from "../schema/projects.ts";
import { profileOf } from "../schema/profiles.ts";
import { type LocalReport } from "../schema/reports.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import {
  type NeedItem,
  type NeedsAnswer,
  type TaskAnswer,
  type WorkAnswer,
  type WorkItem,
} from "../schema/state.ts";
import { type Task } from "../schema/tasks.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { author } from "../schema/workflows.ts";
import { recommendationOf } from "../asking.ts";
import { isOpen } from "../designs.ts";
import { progressLabel, progressTone } from "../progress.ts";
import { nameOf } from "../roadmaps.ts";
import { inProject, taskName } from "../tasks.ts";
import { stepNames } from "../workflows-words.ts";
import { approverOf, designSteps, stepWords } from "./design-steps.ts";
import { detailOf } from "./details.ts";
import { projectView } from "./held.ts";
import { missingIn, type Kept } from "./missing.ts";
import { needs, waitsSince } from "./needs.ts";
import { pageOf, pullsIn, withHistory } from "./page.ts";
import { stepLabel } from "./run-step.ts";
import { stageOf } from "./stage.ts";
import { needsOf } from "./stage-now.ts";
import { partTitles, type Part } from "./stage-path.ts";
import { subjectOf, type Subject } from "./stage-subject.ts";
import { aboutWork } from "./step-row.ts";
import { waitOf } from "./step-time.ts";
import { busyTasks, key, queue, type Entry, type QueueItem } from "./work.ts";

// What is saved. Its snapshots already have the newest state of each item.
export interface Saved {
  overview?: Kept;
  // The page of a project, if somebody ever opened it.
  project(id: string): Kept | undefined;
  // What the overview left out about a task.
  history(taskId: string): History | Promise<History>;
  reports(runId: string): LocalReport[];
}

export type Refusal = {
  status: 404 | 409;
  error: string;
  projects?: { id: string; name: string }[];
};

export const isRefusal = (answer: object): answer is Refusal =>
  "error" in answer;

const nothingRead: Refusal = {
  status: 409,
  error: "Ducky has not read anything yet. Try again in a minute.",
};

const noProject: Refusal = {
  status: 404,
  error: "This project is not in Ducky.",
};

const noTask: Refusal = {
  status: 404,
  error:
    "No list that Ducky saved has this task. Open its project on the page, then try again.",
};

const named = ({ id, name }: { id: string; name: string }) => ({ id, name });

// A project where nothing happened can have older pull requests.
const readAt = ({ data, last }: Kept) =>
  Math.min(last.at, data.pullsReadAt ? Date.parse(data.pullsReadAt) : Infinity);

// When the oldest source of a project was read. One that is paused or that fails still shows
// what it gave before.
const sourcesAt = ({ outage, uses = [] }: LinkedProject) =>
  Math.min(
    ...[outage?.readAt, ...uses.map((s) => s.readAt ?? s.pausedAt)].flatMap(
      (at) => (at ? Date.parse(at) : []),
    ),
  );

// Never too low.
const aged = (at: number, now: number) => ({
  readAt: new Date(at).toISOString(),
  age: Math.max(0, Math.ceil((now - at) / 1000)),
});

type Read = {
  project: LinkedProject;
  view: Snapshot;
  at: number;
  // Absent when nobody ever opened its page.
  kept?: Kept;
};

// Without its page, the overview still knows the tasks of the owner.
function ownWork(project: LinkedProject, overview: Snapshot): Snapshot {
  const view = projectView(project.id, overview);
  const held = overview.held?.find((h) => h.projectId === project.id);
  const known = view.tasks.map((task) =>
    held?.tasks.some((t) => t.id === task.id && t.linkedOnly)
      ? { ...task, linkedOnly: true as const }
      : task,
  );
  const more = overview.tasks.filter(
    (task) =>
      isListed(task) &&
      inProject(task, project) &&
      !known.some((t) => t.id === task.id),
  );
  return { ...view, tasks: [...known, ...more] };
}

// A kept page with what the newer overview knows. What is only on the page and ended since
// stays, so its age still counts.
function caughtUp(
  project: LinkedProject,
  overview: Snapshot,
  page: Snapshot,
): Snapshot {
  const own = ownWork(project, overview);
  const held = overview.held?.find((h) => h.projectId === project.id);
  const isNew = ({ id }: Task) => !page.tasks.some((t) => t.id === id);
  // The overview has every agent of a project, so one that it lacks is gone.
  const agents = held
    ? page.agents.filter((a) => held.agents.includes(a.id))
    : page.agents;
  return {
    ...page,
    agents: [
      ...agents,
      ...own.agents.filter((a) => !agents.some(({ id }) => id === a.id)),
    ],
    prs: pullsIn(page, own),
    tasks: [
      // One that only work named can be in the list by now.
      ...page.tasks.map((task) =>
        task.linkedOnly
          ? (own.tasks.find((t) => t.id === task.id && !t.linkedOnly) ?? task)
          : task,
      ),
      ...own.tasks.filter(isNew),
    ],
  };
}

function readProject(
  project: LinkedProject,
  overview: Kept,
  kept: Kept | undefined,
): Read {
  const { data, last } = overview;
  return {
    ...{ project, kept },
    view: kept
      ? pageOf(
          data,
          kept.last.at < last.at
            ? caughtUp(project, data, kept.data)
            : kept.data,
          project.id,
        )
      : ownWork(project, data),
    at: Math.min(last.at, sourcesAt(project), kept ? readAt(kept) : Infinity),
  };
}

// What every answer has. Its age is the one of its oldest part.
function base(overview: Kept, reads: Read[], now: number, projectId?: string) {
  const views = reads.flatMap(({ kept, project }) =>
    kept ? [{ ...kept, projectId: project.id }] : [],
  );
  const missing = missingIn(overview.data, overview.last, views, projectId);
  const asked = (overview.data.projects ?? []).filter(
    (p) => projectId === undefined || p.id === projectId,
  );
  const times = [...asked.map(sourcesAt), ...reads.map((r) => r.at)];
  return {
    ...aged(Math.min(overview.last.at, ...times), now),
    complete: !missing.length,
    ...([overview, ...views].some(({ last }) => last.behind) && {
      behind: true as const,
    }),
    missing,
  };
}

// A linked project, or one that is not available, which has nothing but its reason.
function find(id: string | undefined, { projects, unavailable }: Snapshot) {
  if (id === undefined) return { projects: projects ?? [] };
  const project = projects?.find((p) => p.id === id);
  return project || unavailable?.some((p) => p.id === id)
    ? { projects: project ? [project] : [] }
    : undefined;
}

function taskIn({ kind, value }: Entry) {
  switch (kind) {
    case "Task":
      return value.id;
    case "Plan":
      return value.request.taskId;
    case "Agent":
    case "PR":
    case "Workflow":
    case "Design":
    case "Result":
    case "Split":
    case "End":
    case "Refused":
      return value.taskId;
    default:
      return;
  }
}

function addressOf({ kind, value }: Entry) {
  if (kind === "PR" || kind === "Task" || kind === "End") return value.url;
  return kind === "Workflow" ? value.pull?.url : undefined;
}

function needItem(
  item: QueueItem,
  overview: Snapshot,
  projects: NeedItem["projects"],
): NeedItem {
  const { entry, reason, tone } = item;
  return {
    ...{ key: key(entry), kind: entry.kind, title: entry.value.title },
    ...{ reason, tone, projects },
    id: entry.kind === "PR" ? undefined : entry.value.id,
    detail: detailOf(entry) || undefined,
    since: waitsSince(item, overview) || undefined,
    taskId: taskIn(entry),
    url: addressOf(entry) || undefined,
    recommend:
      entry.kind === "Workflow" ? recommendationOf(entry.value) : undefined,
  };
}

export function needsAnswer(
  { overview, project }: Saved,
  projectId?: string,
  now = Date.now(),
): NeedsAnswer | Refusal {
  if (!overview) return nothingRead;
  const { data } = overview;
  const found = find(projectId, data);
  if (!found) return noProject;
  const { count, groups, outside, waiting } = needs(data);
  const groupOf = (item: QueueItem) =>
    groups.find((g) => g.items.some((i) => key(i.entry) === key(item.entry)));
  if (projectId === undefined)
    return {
      ...base(overview, [], now),
      count,
      items: [
        ...groups.flatMap(({ items, projects }) =>
          items.map((item) => needItem(item, data, projects)),
        ),
        ...waiting.map((item) => needItem(item, data, [])),
      ],
      outside: outside.map((item) => needItem(item, data, [])),
      projects: found.projects.map((p) => ({
        ...named(p),
        ...aged(Math.min(overview.last.at, sourcesAt(p)), now),
      })),
    };
  const reads = found.projects.map((p) =>
    readProject(p, overview, project(p.id)),
  );
  const items = reads.flatMap(({ project, view }) =>
    queue(view, data).map((item) =>
      needItem(item, data, groupOf(item)?.projects ?? [named(project)]),
    ),
  );
  return {
    ...base(overview, reads, now, projectId),
    ...{ count: items.length, items, outside: [] },
    projects: reads.map(({ at, project }) => ({
      ...{ ...named(project), ...aged(at, now) },
    })),
  };
}

// The part after the one where the work is.
function nextOf(path: Part[]) {
  const at = path.findIndex((p) => p.state === "now" || p.state === "you");
  const next = path.slice(at + 1).find((p) => p.state === "later");
  return next && { id: next.id, name: partTitles[next.id] };
}

const partsOf = (path: Part[]) =>
  path.map(({ id, state }) => ({ id, name: partTitles[id], state }));

function workItem(subject: Subject): WorkItem {
  const { overview, prs, run, taskId, view } = subject;
  const task = subject.task!;
  const { needed, now, path, words } = stageOf(subject, { short: true });
  const about = aboutWork(
    { taskId, workId: run?.id },
    overview,
    pullsIn(view, overview),
  );
  const { step } = about;
  const wait = waitOf(about, overview);
  return {
    ...{ id: task.id, name: taskName(task.id), title: task.title },
    url: task.url || undefined,
    parentId: task.parentId,
    state: {
      ...{ kind: now.kind, label: words.label, tone: words.tone },
      detail: words.text || undefined,
      since: words.since || undefined,
    },
    needsYou: needed,
    path: path && partsOf(path),
    next: path && nextOf(path),
    waits: wait && { since: wait.since, you: wait.you },
    plan: step && {
      ...{ id: step.plan.id, name: nameOf(step.plan), step: step.number },
      of: step.plan.steps.length,
    },
    workflowId: run?.id,
    pulls: prs.map(({ number, url }) => ({ number, url })),
  };
}

// A task that is there only because an agent or a pull request names it is in no list.
const isListed = (task: Task) => !task.linkedOnly && !task.completed;

const sourceOf = (
  view: Snapshot,
  overview: Snapshot,
  project?: LinkedProject,
) => ({
  ...{ view, overview, project, busy: busyTasks(overview, view) },
  pulls: pullsIn(view, overview),
});

function workItems(
  tasks: Task[],
  view: Snapshot,
  overview: Snapshot,
  project?: LinkedProject,
) {
  const open = tasks.filter(isListed);
  if (!open.length) return [];
  const from = sourceOf(view, overview, project);
  const queued = queue(view, overview);
  return open.map((task) => workItem({ ...subjectOf({ task }, from), queued }));
}

// The open tasks of the overview that no project has.
const outsideOf = ({ projects = [], tasks }: Snapshot, reads: Read[]) =>
  tasks.filter(
    (task) =>
      !projects.some((p) => inProject(task, p)) &&
      !reads.some(({ view }) =>
        view.tasks.some((t) => t.id === task.id && !t.linkedOnly),
      ),
  );

export function workAnswer(
  { overview, project }: Saved,
  projectId?: string,
  now = Date.now(),
): WorkAnswer | Refusal {
  if (!overview) return nothingRead;
  const { data } = overview;
  const found = find(projectId, data);
  if (!found) return noProject;
  const reads = found.projects.map((p) =>
    readProject(p, overview, project(p.id)),
  );
  return {
    ...base(overview, reads, now, projectId),
    projects: reads.map(({ at, kept, project, view }) => ({
      ...{ ...named(project), ...aged(at, now), listed: !!kept },
      tasks: workItems(view.tasks, view, data, project),
    })),
    outside:
      projectId === undefined
        ? workItems(outsideOf(data, reads), data, data)
        : [],
  };
}

const botIn = ({ bots }: Snapshot, id?: string) =>
  bots?.find((b) => b.id === id)?.name;

function stepsIn({ design, overview, run }: Subject): TaskAnswer["steps"] {
  const drawn = design && isOpen(design) ? design : undefined;
  const states = drawn && designSteps(drawn);
  return [
    ...(drawn && states
      ? [
          {
            ...{
              id: "design",
              name: "Write the design",
              state: stepWords[states.write],
            },
            bot: botIn(overview, drawn.designer.botId),
          },
          {
            ...{ id: "approve", name: "Approve the design" },
            state: stepWords[states.approve],
            bot: approverOf(drawn, overview).chief?.name,
          },
        ]
      : []),
    ...(run?.steps ?? []).map((step) => ({
      ...{
        id: step.id,
        name: stepNames[step.id],
        state: stepLabel(run!, step, overview),
      },
      bot: botIn(overview, step.by === author ? run!.botId : step.by),
    })),
  ];
}

function reportOf(
  run: ShownRun | undefined,
  { reports }: Saved,
  overview: Snapshot,
): TaskAnswer["report"] {
  const last = (run ? reports(run.id) : [])
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);
  if (!last) return;
  const { at, botId, id, profile, state } = last;
  const { bugs, checked, criteria, goals, notChecked, parts, said } = last;
  return {
    ...{ id, use: profileOf(profile).use, bot: botIn(overview, botId) },
    ...{ at, state },
    content: { checked, notChecked, criteria, bugs, said, parts, goals },
  };
}

export async function taskAnswer(
  saved: Saved,
  id: string,
  projectId?: string,
  now = Date.now(),
): Promise<TaskAnswer | Refusal> {
  if (!saved.overview) return nothingRead;
  const { data, last } = saved.overview;
  const found = find(projectId, data);
  if (!found) return noProject;
  const isIt = (task: Task) => task.id === id && !task.linkedOnly;
  const holders = found.projects
    .map((p) => readProject(p, saved.overview!, saved.project(p.id)))
    .filter(({ view }) => view.tasks.some(isIt));
  if (holders.length > 1)
    return {
      status: 409,
      error: "This task is in several projects. Add the project.",
      projects: holders.map(({ project }) => named(project)),
    };
  const [holder] = holders;
  if (!holder && (projectId !== undefined || !data.tasks.some(isIt)))
    return noTask;

  const history = await saved.history(id);
  const overview = { data: withHistory(data, history), last };
  const kept = holder?.kept && {
    ...holder.kept,
    data: withHistory(holder.kept.data, history),
  };
  const read = holder && readProject(holder.project, overview, kept);
  // The page of its project can lack it because its list failed. Then say that.
  const without = holder
    ? []
    : found.projects
        .filter((p) => data.tasks.some((t) => isIt(t) && inProject(t, p)))
        .map((p) => readProject(p, overview, saved.project(p.id)));
  const view = read?.view ?? overview.data;
  const subject = subjectOf(
    { task: view.tasks.find(isIt)! },
    sourceOf(view, overview.data, read?.project),
  );
  return {
    ...base(overview, read ? [read] : without, now, read?.project.id),
    ...workItem(subject),
    project: read && named(read.project),
    needs: needsOf(subject).map(({ id, now, reason, tone }) => ({
      ...{ key: id, reason, tone },
      recommend: now.kind === "run" ? recommendationOf(now.run) : undefined,
    })),
    steps: stepsIn(subject),
    agents: subject.agents.map((agent) => ({
      ...{ id: agent.id, title: agent.title },
      tool: orchestratorNames[agent.orchestrator],
      ...{ state: progressLabel(agent), tone: progressTone(agent) },
    })),
    report: reportOf(subject.run, saved, overview.data),
  };
}
