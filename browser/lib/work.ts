import { prReasons, readyLabel } from "../../shared/attention.ts";
import { eligibleAgents, launchBranch } from "../../shared/launch.ts";
import {
  agentPR,
  assignedTaskIds,
  linksTask,
  onBranch,
  prAgents,
  repositoryOf,
  taskIds,
  taskPRs,
} from "../../shared/links.ts";
import {
  needsOwner,
  progressLabel,
  progressOf,
  progressTone,
} from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Issue } from "../../shared/schema/issues.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { ownsIssue, shortName } from "../../shared/tasks.ts";
import {
  agentsOf,
  handlesConflicts,
  isWatching,
  needsLook,
  runLabel,
} from "../../shared/workflows.ts";
import { below } from "./stacks.ts";

// The open pull request of an agent: the one that names it, or one from its
// branch or from the branch that Ducky gave to one of its launches.
export function pullOf(
  agent: Agent,
  assignments: Assignment[] = [],
  prs: PR[],
  repository?: string,
) {
  const launched = assignments
    .filter((a) => a.agentId === agent.id)
    .map((a) => launchBranch(a.requestId));
  return (
    agentPR(agent, prs) ??
    prs.find(
      (p) =>
        (onBranch(agent, p) ||
          (p.isCrossRepository === false && launched.includes(p.branch))) &&
        (!repository || repositoryOf(p.url) === repository.toLowerCase()),
    )
  );
}

// Why the changes of an agent cannot be compared with others. `agents` holds
// every agent, because another project can share the worktree.
export function notComparable(
  agent: Agent,
  agents: Agent[],
  project: Pick<DuckyProject, "sourceId">,
) {
  const { workspace } = agent;
  if (!workspace) return "Ducky does not know its worktree.";
  const place = (a: Agent) => a.checkout ?? a.workspace?.id;
  if ([workspace.id, place(agent)].includes(project.sourceId))
    return "It works in the main checkout of the project.";
  if (agents.some((a) => a.id !== agent.id && place(a) === place(agent)))
    return "It shares its worktree with another agent.";
}

// The agents of a task as the overview shows them. The data of a project knows
// more links, but is refreshed less often.
export function taskAgents(taskId: string, data: Snapshot, live: Snapshot) {
  const linked = (view: Snapshot) =>
    view.agents.filter((a) => taskIds(a, view).includes(taskId));
  const ids = new Set([...linked(data), ...linked(live)].map((a) => a.id));
  return live.agents.filter((a) => ids.has(a.id));
}

// The agents that can get a message now: those of the task, or of the whole project
// without one.
export const reusableAgents = (
  data: Snapshot,
  projectId: string,
  taskId?: string,
) =>
  eligibleAgents(data, projectId).filter(
    (a) => !taskId || taskIds(a, data).includes(taskId),
  );

// The agents that need the owner first, then those that work. The finished ones
// are apart.
export function byProgress(agents: Agent[]) {
  const rank = (agent: Agent) =>
    needsOwner(agent) ? 0 : progressOf(agent).kind === "working" ? 1 : 2;
  const finished = (agent: Agent) => progressOf(agent).kind === "finished";
  return {
    left: agents.filter((a) => !finished(a)).sort((a, b) => rank(a) - rank(b)),
    finished: agents.filter(finished),
  };
}

// What My tasks lists: the tasks of the owner.
export const mine = (data: Snapshot) => data.tasks.filter((t) => !t.linkedOnly);

export type TaskState = { kind: "ready" } | { kind: "blocked"; count: number };

// The tasks that an agent is working on, or may be. One that waits for an
// answer counts, and so does a launch that is not confirmed or a workflow that goes
// on. An agent that is done still counts while its pull request is open, in any of
// the views.
export function busyTasks(...views: Snapshot[]) {
  const hasPR = (agent: Agent, data: Snapshot) =>
    views.some(({ prs }) => !!pullOf(agent, data.assignments, prs));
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
      ...(data.workflows?.runs ?? []).flatMap((r) =>
        r.state.kind === "waiting" ? [r.taskId] : [],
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

export const findingOf = (pr: PR, data: Snapshot) =>
  data.findings?.find((f) => f.url.toLowerCase() === pr.url.toLowerCase());

// The agent got the findings, and pushed nothing and answered nothing.
const unhandled = (pr: PR, data: Snapshot) =>
  findingOf(pr, data)?.sent?.state === "nothing";

const unhandledLabel = "Findings not handled";

// The workflow of a task: the one that goes on, or the last one.
export const runOf = (taskId: string, { workflows }: Snapshot) =>
  workflows?.runs
    .filter((r) => r.taskId === taskId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];

// The workflows that need the owner.
const endedRuns = ({ workflows }: Snapshot) =>
  (workflows?.runs ?? []).filter(needsLook);

// What Ducky knows once it accepted a change of the workflows.
export function withWorkflow(
  { saved, runs }: NonNullable<Snapshot["workflows"]> = { saved: [], runs: [] },
  request: WorkflowRequest,
): NonNullable<Snapshot["workflows"]> {
  if (request.type === "save") {
    const { workflow } = request;
    const others = saved.filter((w) => w.sourceId !== workflow.sourceId);
    return { saved: [...others, workflow], runs };
  }
  return {
    saved,
    runs: runs.map((run): ShownRun => {
      if (run.id !== request.id) return run;
      const { state } = run;
      if (request.type === "dismiss" && isWatching(run))
        return { ...run, seen: true };
      return {
        ...run,
        state:
          request.type === "stop" && state.kind === "waiting"
            ? {
                kind: "stopped",
                step: state.step,
                reason: "You stopped it.",
                at: new Date().toISOString(),
              }
            : state,
        dismissed: true,
      };
    }),
  };
}

// What the lists say about a task: if it is ready or blocked, where its workflow is,
// and what its pull requests need.
export function taskNote(task: Task, data: Snapshot, busy: Set<string>) {
  const state = taskState(task, data, busy);
  const prs = taskPRs(task.id, data);
  const stuck = prs.filter((p) => p.conflicts);
  const fixing = stuck.filter((p) => fixOf(p, data)?.state === "fixing");
  const conflicts = stuck.some(
    (p) => !fixing.includes(p) && !handlesConflicts(p, data),
  );
  const ignored = prs.some((p) => unhandled(p, data));
  const answering = prs.some(
    (p) => findingOf(p, data)?.sent?.state === "working",
  );
  const run = runOf(task.id, data);
  const at = run && !run.dismissed ? runLabel(run) : undefined;
  const texts = [
    ...(state ? [stateLabel(state)] : []),
    ...(at ? [at.label] : []),
    ...(conflicts ? ["Conflicts"] : []),
    ...(fixing.length ? ["Fixing conflicts"] : []),
    ...(ignored ? [unhandledLabel] : []),
    ...(answering ? ["Fixing the findings"] : []),
  ];
  if (!texts.length) return;
  return {
    // The workflow and its pull request can say the same.
    text: [...new Set(texts)].join(" · "),
    tone:
      conflicts ||
      ignored ||
      state?.kind === "blocked" ||
      at?.tone === "waiting"
        ? "waiting"
        : fixing.length || answering || at?.tone === "running"
          ? "running"
          : "done",
    stuck: stuck.some((p) => !handlesConflicts(p, data)),
  };
}

export type Entry =
  | { kind: "Agent"; value: Agent }
  | { kind: "PR"; value: PR }
  | { kind: "Task"; value: Task }
  | { kind: "Issue"; value: Issue }
  | { kind: "Plan"; value: Plan }
  | { kind: "Workflow"; value: ShownRun };

export type QueueItem = { entry: Entry; reason: string; tone: string };

export const agentEntry = (value: Agent): Entry => ({ kind: "Agent", value });

export const prEntry = (value: PR): Entry => ({ kind: "PR", value });

export const taskEntry = (value: Task): Entry => ({ kind: "Task", value });

export const issueEntry = (value: Issue): Entry => ({ kind: "Issue", value });

export const planEntry = (value: Plan): Entry => ({ kind: "Plan", value });

// Its key is the item of its notification.
export const runEntry = (value: ShownRun): Entry => ({
  kind: "Workflow",
  value,
});

export function planStatus({ state }: Plan, paused: boolean) {
  switch (state.kind) {
    case "stopped":
      return { tone: "waiting", label: "Not started", detail: state.reason };
    case "unconfirmed":
      return { tone: "failed", label: "Unconfirmed", detail: state.reason };
    case "waiting":
      return {
        tone: "idle",
        label: paused ? "Paused" : "Waiting",
        detail: state.note,
      };
  }
}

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

// The checkout of a task's projects, or undefined when they have none or several.
export function taskCheckout(task: Task, { projects = [] }: Snapshot) {
  const ids = new Set(
    projects.filter((p) => inProject(task, p)).map((p) => p.sourceId),
  );
  return ids.size === 1 ? [...ids][0] : undefined;
}

// The checkout where a run without a project starts.
export const checkoutOf = (data: Snapshot) =>
  data.sources?.find((p) => p.enabled && p.canStart);

// The tools that know a checkout and are answering. None while Git cannot read it.
export function toolsOf(data: Snapshot, sourceId?: string) {
  const source = data.sources?.find((p) => p.id === sourceId);
  return !source || source.outage?.blocked ? [] : source.orchestrators;
}

// Why nothing can start in a checkout now.
export const sourceProblem = (source?: SourceProject) =>
  source?.outage?.blocked ? source.outage.reason : undefined;

// Why nothing can start in a project now. Only the overview has the latest answer.
export function projectProblem(
  project: Pick<DuckyProject, "id"> | undefined,
  overview: Snapshot,
) {
  const outage = overview.projects?.find((p) => p.id === project?.id)?.outage;
  return outage?.blocked ? outage.reason : undefined;
}

// Why nothing can be asked to an agent of this tool now.
export const toolProblem = (tool: OrchestratorId, overview: Snapshot) =>
  overview.errors[tool] && `${orchestratorNames[tool]} does not answer now.`;

// The one bound project a global card belongs to, or undefined when none or several do.
export function projectFor(e: Entry, data: Snapshot) {
  if (e.kind === "Issue") return;
  const projects = data.projects ?? [];
  if (e.kind === "Plan")
    return projects.find((p) => p.id === e.value.request.projectId);
  if (e.kind === "Workflow")
    return projects.find((p) => p.id === e.value.projectId);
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
  if (e.kind === "Issue" || e.kind === "Plan" || e.kind === "Workflow")
    return records;
  if (e.kind === "Agent") {
    const agents = prAgents(data);
    records.push(...linkedTasks(e, data).map(taskEntry));
    records.push(
      ...data.prs
        .filter((pr) => agents.get(pr.url)?.some((a) => a.id === e.value.id))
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
    records.push(...(prAgents(data).get(e.value.url) ?? []).map(agentEntry));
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
  const items: QueueItem[] = (data.plans?.list ?? [])
    .filter((plan) => plan.state.kind !== "waiting")
    .map((plan) => {
      const { tone, label } = planStatus(plan, false);
      return { entry: planEntry(plan), tone, reason: "Plan · " + label };
    });
  const ended = endedRuns(data);
  // A workflow speaks for its agents, also after the owner dismissed it. What they do
  // later is other work.
  const told = (agent: Agent) =>
    data.workflows?.runs.some((run) => {
      const { state, dismissed } = run;
      if (state.kind === "waiting") return false;
      if (!agentsOf(run, data.assignments).has(agent.id)) return false;
      return state.at
        ? Date.parse(agent.updatedAt) <= Date.parse(state.at)
        : !dismissed;
    });
  for (const agent of data.agents.filter((a) => needsOwner(a) && !told(a)))
    items.push({
      entry: agentEntry(agent),
      tone: progressTone(agent),
      reason: progressLabel(agent),
    });
  for (const run of ended) {
    const { tone, label } = runLabel(run);
    items.push({ entry: runEntry(run), tone, reason: label });
  }
  // The pull requests that have a task in the list.
  const owned = new Set<PR>();
  for (const task of data.tasks) {
    const prs = taskPRs(task.id, data);
    for (const p of prs) owned.add(p);
    // The workflow says it for its task.
    const said = ended.some((r) => r.taskId === task.id);
    const reasons = [
      ...(!said &&
      prs.some(
        (p) =>
          p.conflicts &&
          fixOf(p, data)?.state === "remain" &&
          !handlesConflicts(p, data),
      )
        ? ["Conflicts remain"]
        : []),
      ...(!said && prs.some((p) => unhandled(p, data)) ? [unhandledLabel] : []),
    ];
    if (reasons.length)
      items.push({
        entry: taskEntry(task),
        tone: "waiting",
        reason: reasons.join(" · "),
      });
  }
  for (const p of data.prs) {
    const reasons = [
      ...(!owned.has(p) && unhandled(p, data) ? [unhandledLabel] : []),
      ...prReasons(p, below(p, data.prs), handlesConflicts(p, data)),
    ];
    if (reasons.length)
      items.push({
        entry: prEntry(p),
        tone:
          p.ci === "failed"
            ? "failed"
            : reasons.every((r) => r === readyLabel)
              ? "passed"
              : "waiting",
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
          ? entry.value.provider + " · " + progressLabel(entry.value)
          : label(entry, data) +
            (entry.value.ci ? " · CI " + entry.value.ci : "");
      return [
        {
          entry,
          label: text,
          at: entry.value.updatedAt,
          tone:
            entry.kind === "Agent"
              ? progressTone(entry.value)
              : (entry.value.ci ?? "idle"),
        },
      ];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
