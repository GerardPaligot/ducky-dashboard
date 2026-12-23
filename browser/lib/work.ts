import {
  agentPR,
  linksTask,
  repositoryOf,
  taskPRs,
} from "../../shared/links.ts";
import {
  type Agent,
  type DuckyProject,
  type Issue,
  type PR,
  type Snapshot,
  type Task,
} from "../../shared/schema.ts";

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

export const label = (e: Entry) =>
  e.kind === "PR" ? "#" + e.value.number : key(e);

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
  task.id === project.asanaProjectId ||
  task.parentId === project.asanaProjectId ||
  !!task.projects?.some((p) => p.id === project.asanaProjectId);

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
  const matches = projects.filter(
    (p) =>
      tasks.some((t) => inProject(t, p)) &&
      (!repository || p.repository.toLowerCase() === repository),
  );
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

export function queue(data: Snapshot) {
  const items: QueueItem[] = [];
  for (const agent of data.agents) {
    const reason =
      agent.status === "failed" && agent.unread !== false
        ? "Run failed"
        : agent.status === "waiting"
          ? "Needs input"
          : agent.status === "done" && agent.unread
            ? "Finished · Unread"
            : null;
    if (reason)
      items.push({ entry: agentEntry(agent), tone: agent.status, reason });
  }
  for (const p of data.prs) {
    const reason =
      p.ci === "failed"
        ? "CI failed"
        : p.review === "changes"
          ? "Changes requested"
          : p.reviewRequestedFromMe
            ? "Review requested"
            : null;
    if (reason)
      items.push({
        entry: prEntry(p),
        tone: p.ci === "failed" ? "failed" : "waiting",
        reason,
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
      const label =
        entry.kind === "Agent"
          ? entry.value.provider +
            " · " +
            (entry.value.stage || entry.value.status)
          : "#" + entry.value.number + " · CI " + entry.value.ci;
      return [
        {
          entry,
          label,
          at: entry.value.updatedAt,
          tone: entry.kind === "Agent" ? entry.value.status : entry.value.ci,
        },
      ];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
