import {
  activityLabels,
  agentNeeds,
  prReasons,
} from "../../shared/attention.ts";
import { launchBranch } from "../../shared/launch.ts";
import {
  agentPR,
  linksTask,
  repositoryOf,
  taskPRs,
} from "../../shared/links.ts";
import { publicationLabels, publicationState } from "../../shared/publish.ts";
import {
  type Agent,
  type DuckyProject,
  type Issue,
  type PR,
  type Snapshot,
  type Task,
} from "../../shared/schema.ts";
import { ownsIssue, shortName } from "../../shared/tasks.ts";

export type TaskState = { kind: "ready" } | { kind: "blocked"; count: number };

// The tasks that an agent is working on, or may be. One that waits for an
// answer counts, and so does a launch that is not confirmed. An agent that is
// done still counts while its pull request is open, in any of the views.
export function busyTasks(...views: Snapshot[]) {
  const hasPR = (agent: Agent, data: Snapshot) => {
    const branches = (data.assignments ?? [])
      .filter((a) => a.agentId === agent.id)
      .map((a) => launchBranch(a.requestId));
    if (agent.branch) branches.push(agent.branch);
    return views.some(
      ({ prs }) =>
        !!agentPR(agent, prs) ||
        prs.some(
          (p) => p.isCrossRepository === false && branches.includes(p.branch),
        ),
    );
  };
  return new Set(
    views.flatMap((data) => [
      ...data.agents
        .filter(
          (a) =>
            a.status === "running" || a.status === "waiting" || hasPR(a, data),
        )
        .flatMap((a) => assignedTaskIds(a, data)),
      ...(data.assignments ?? []).flatMap((a) =>
        a.taskId && (a.status === "pending" || a.status === "uncertain")
          ? [a.taskId]
          : [],
      ),
    ]),
  );
}

// What still blocks a task. One that Ducky could not read may still be open.
export function blockers(task: Task) {
  if (task.completed || !task.relations) return;
  const { tasks, unchecked } = task.relations.blockedBy;
  const open = tasks.filter((t) => !t.completed);
  const count = open.length + unchecked;
  return count ? { open, unchecked, count } : undefined;
}

// Undefined when there is nothing to say, or when Ducky cannot tell.
export function taskState(
  task: Task,
  data: Snapshot,
  busy: Set<string>,
): TaskState | undefined {
  if (task.completed || !task.relations) return;
  const blocked = blockers(task);
  if (blocked) return { kind: "blocked", count: blocked.count };
  // Without its agents and pull requests, a task may have started.
  const { paseo, orca, github } = data.errors;
  if (paseo || orca || github) return;
  if (busy.has(task.id) || taskPRs(task.id, data).length) return;
  // A linked pull request that is not in the list may be open.
  if (task.prUrls?.length) return;
  return { kind: "ready" };
}

export const stateLabel = (state: TaskState) =>
  state.kind === "ready"
    ? "Ready"
    : `Blocked by ${state.count} ${state.count === 1 ? "task" : "tasks"}`;

export const fixOf = (pr: PR, data: Snapshot) =>
  data.fixes?.find((f) => f.url.toLowerCase() === pr.url.toLowerCase());

// What the lists say about a task: if it is ready or blocked, and what its pull
// requests need.
export function taskNote(task: Task, data: Snapshot, busy: Set<string>) {
  const state = taskState(task, data, busy);
  const stuck = taskPRs(task.id, data).filter((p) => p.conflicts);
  const fixing = stuck.filter((p) => fixOf(p, data)?.state === "fixing");
  const conflicts = stuck.length > fixing.length;
  const texts = [
    ...(state ? [stateLabel(state)] : []),
    ...(conflicts ? ["Conflicts"] : []),
    ...(fixing.length ? ["Fixing conflicts"] : []),
  ];
  if (!texts.length) return;
  return {
    text: texts.join(" · "),
    tone:
      conflicts || state?.kind === "blocked"
        ? "waiting"
        : fixing.length
          ? "running"
          : "done",
    stuck: stuck.length > 0,
  };
}

export type Entry =
  | { kind: "Agent"; value: Agent }
  | { kind: "PR"; value: PR }
  | { kind: "Task"; value: Task }
  | { kind: "Issue"; value: Issue };

export type QueueItem = { entry: Entry; reason: string; tone: string };

export const agentEntry = (value: Agent): Entry => ({ kind: "Agent", value });

export const prEntry = (value: PR): Entry => ({ kind: "PR", value });

export const taskEntry = (value: Task): Entry => ({ kind: "Task", value });

export const issueEntry = (value: Issue): Entry => ({ kind: "Issue", value });

export function key(e: Entry) {
  return e.kind === "PR"
    ? (repositoryOf(e.value.url) ?? "") + "#" + e.value.number
    : e.kind + ":" + e.value.id;
}

// Numbers repeat across repositories, so name the repository when the view
// holds pull requests of several.
export function pullRepository(
  repository: string | undefined,
  { prs }: Pick<Snapshot, "prs">,
) {
  const names = new Set(prs.map((p) => repositoryOf(p.url)));
  if (!repository || names.size < 2) return;
  const short = shortName(repository);
  const sameShort = [...names].filter((n) => n && shortName(n) === short);
  return sameShort.length > 1 ? repository : short;
}

export function pullLabel(
  number: number,
  repository: string | undefined,
  data: Pick<Snapshot, "prs">,
) {
  const name = pullRepository(repository, data);
  return (name ? name + " " : "") + "#" + number;
}

export const label = (e: Entry, data: Pick<Snapshot, "prs">) =>
  e.kind === "PR"
    ? pullLabel(e.value.number, repositoryOf(e.value.url), data)
    : key(e);

export function taskIds(agent: Agent, data: Snapshot) {
  return [
    ...new Set([
      ...(agent.taskId ? [agent.taskId] : []),
      ...(agent.taskLinks ?? []).map((link) => link.taskId),
      ...(data.assignments ?? [])
        .filter((a) => a.agentId === agent.id)
        .flatMap((a) => (a.taskId ? [a.taskId] : [])),
    ]),
  ];
}

// Excludes tasks suggested only by a matching name.
export const assignedTaskIds = (agent: Agent, data: Snapshot) =>
  taskIds(
    {
      ...agent,
      taskLinks: agent.taskLinks?.filter((link) => link.via !== "name"),
    },
    data,
  );

export function linkedTasks(
  e: Extract<Entry, { kind: "Agent" | "PR" }>,
  data: Snapshot,
) {
  if (e.kind === "Agent") {
    const ids = taskIds(e.value, data);
    return data.tasks.filter((task) => ids.includes(task.id));
  }
  return data.tasks.filter((task) => linksTask(e.value, task));
}

export const inProject = (task: Task, project: DuckyProject) =>
  project.tasks.tracker === "asana"
    ? [
        task.id,
        task.parentId,
        ...(task.projects ?? []).map((p) => p.id),
      ].includes(project.tasks.id)
    : ownsIssue(project, task.id);

// The one bound project a global card belongs to, or undefined when none or several do.
export function projectFor(e: Entry, data: Snapshot) {
  if (e.kind === "Issue") return;
  const projects = data.projects ?? [];
  const byWorkspace =
    e.kind === "Agent"
      ? projects.filter((p) => p.workspaceId === e.value.workspace?.id)
      : [];
  if (byWorkspace.length === 1) return byWorkspace[0];
  const tasks = e.kind === "Task" ? [e.value] : linkedTasks(e, data);
  const repository = e.kind === "PR" ? repositoryOf(e.value.url) : undefined;
  const here = repository
    ? projects.filter((p) => p.repository.toLowerCase() === repository)
    : projects;
  const byTask = here.filter((p) => tasks.some((t) => inProject(t, p)));
  // A project of GitHub Issues holds every pull request of its repository.
  const matches =
    byTask.length || !repository
      ? byTask
      : here.filter((p) => p.tasks.tracker === "github");
  return matches.length === 1 ? matches[0] : undefined;
}

export function linked(e: Entry, data: Snapshot) {
  const records: Entry[] = [];
  if (e.kind === "Issue") return records;
  const includesPR = (taskId: string, pr: PR) =>
    taskPRs(taskId, data).some((p) => p.url === pr.url);
  if (e.kind === "Agent") {
    const ids = assignedTaskIds(e.value, data);
    records.push(...linkedTasks(e, data).map(taskEntry));
    records.push(
      ...data.prs
        .filter(
          (pr) =>
            pr === agentPR(e.value, data.prs) ||
            ids.some((id) => includesPR(id, pr)),
        )
        .map(prEntry),
    );
  } else if (e.kind === "Task") {
    records.push(...taskPRs(e.value.id, data).map(prEntry));
    records.push(
      ...data.agents
        .filter((agent) => taskIds(agent, data).includes(e.value.id))
        .map(agentEntry),
    );
  } else {
    records.push(...linkedTasks(e, data).map(taskEntry));
    records.push(
      ...data.agents
        .filter(
          (agent) =>
            agentPR(agent, data.prs) === e.value ||
            assignedTaskIds(agent, data).some((id) => includesPR(id, e.value)),
        )
        .map(agentEntry),
    );
  }
  return records;
}

// A pull request without CI has nothing to wait for.
export const isApproved = (pr: PR) =>
  !pr.draft &&
  !pr.conflicts &&
  pr.review === "approved" &&
  (!pr.ci || pr.ci === "passed");

export const approvedFilter = "approved · ready";

export function queue(data: Snapshot) {
  const items: QueueItem[] = [];
  for (const agent of data.agents) {
    const need = agentNeeds(agent);
    const state = publicationState(agent, data.publications);
    if (state === "not-pushed" && need !== "agent-failed")
      items.push({
        entry: agentEntry(agent),
        tone: "waiting",
        reason: publicationLabels[state],
      });
    else if (need)
      items.push({
        entry: agentEntry(agent),
        tone: agent.status,
        reason:
          need === "agent-finished"
            ? "Finished · Unread"
            : activityLabels[need],
      });
  }
  for (const task of data.tasks)
    if (
      taskPRs(task.id, data).some(
        (p) => p.conflicts && fixOf(p, data)?.state === "remain",
      )
    )
      items.push({
        entry: taskEntry(task),
        tone: "waiting",
        reason: "Conflicts remain",
      });
  for (const p of data.prs) {
    const reasons = prReasons(p);
    if (reasons.length)
      items.push({
        entry: prEntry(p),
        tone: p.ci === "failed" ? "failed" : "waiting",
        reason: reasons.join(" · "),
      });
  }
  return items;
}

export function age(date?: string) {
  if (!date || !Number.isFinite(Date.parse(date))) return "—";
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60000));
  return m < 1
    ? "now"
    : m < 60
      ? m + "m"
      : m < 1440
        ? Math.floor(m / 60) + "h"
        : Math.floor(m / 1440) + "d";
}

export function events(data: Snapshot) {
  return [...data.agents.map(agentEntry), ...data.prs.map(prEntry)]
    .flatMap((entry) => {
      if (
        (entry.kind !== "Agent" && entry.kind !== "PR") ||
        !entry.value.updatedAt
      )
        return [];
      const text =
        entry.kind === "Agent"
          ? entry.value.provider +
            " · " +
            (entry.value.stage || entry.value.status)
          : label(entry, data) +
            (entry.value.ci ? " · CI " + entry.value.ci : "");
      return [
        {
          entry,
          label: text,
          at: entry.value.updatedAt,
          tone:
            entry.kind === "Agent"
              ? entry.value.status
              : (entry.value.ci ?? "idle"),
        },
      ];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
