// The overview has open work, and only what a page shows without a click of what is over.
// The server and the demo use these, and the history gives the rest when it is opened.
import { blockLaunches } from "./blocked.ts";
import { isOpen } from "./designs.ts";
import { checkLaunches, historyOf, lastCheck, toTryOf } from "./final.ts";
import { launchBranch } from "./launch.ts";
import { repositoryOf } from "./links.ts";
import { type Agent } from "./schema/agents.ts";
import { type ShownDesign } from "./schema/designs.ts";
import { type History } from "./schema/history.ts";
import { type Check } from "./schema/checks.ts";
import { type Assignment } from "./schema/launch.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type ShownRun } from "./schema/workflows.ts";
import { agentsOf } from "./workflows-runs.ts";

const agentOf = (a: Assignment) => a.agentId ?? a.existingAgentId;
// The launch of a branch that has the name that Ducky gave it, without a number.
const branchLaunch = (branch: string) => branch.slice(launchBranch("").length);

// What tells which work is still open, in a whole snapshot.
function facts(data: Snapshot) {
  const assignments = data.assignments ?? [];
  const agents = new Set(data.agents.map((a) => a.id));
  const listed = new Set(
    assignments
      .filter((a) => agents.has(agentOf(a) ?? ""))
      .map((a) => a.requestId),
  );
  const openTasks = new Set(
    data.tasks.filter((t) => !t.completed).map((t) => t.id),
  );
  const repositories = new Map(
    (data.projects ?? []).map((p) => [p.id, p.repository?.toLowerCase()]),
  );
  // The repositories whose default branch passed.
  const green = new Set(
    (data.health ?? [])
      .filter((h) => h.state.kind === "passed")
      .map((h) => h.repository.toLowerCase()),
  );
  const broken = (projectId: string) =>
    !green.has(repositories.get(projectId) ?? "");
  const pulls = new Set(
    data.prs.map((pr) => repositoryOf(pr.url) + "#" + pr.number),
  );
  const hasPull = (projectId: string, number: number) =>
    pulls.has(repositories.get(projectId) + "#" + number);
  return { assignments, agents, listed, openTasks, broken, hasPull };
}

type Facts = ReturnType<typeof facts>;

// All of the rule of the runs, but for the designs that keep their builder.
function runStays(
  run: ShownRun,
  { assignments, agents, openTasks, broken }: Facts,
  talks: Set<string>,
) {
  return (
    !run.dismissed ||
    // It needs the owner until they tried it.
    !!toTryOf(run) ||
    openTasks.has(run.taskId ?? "") ||
    [...agentsOf(run, assignments)].some((id) => agents.has(id)) ||
    talks.has(run.id) ||
    (!!run.repair && broken(run.projectId))
  );
}

function designStays(
  design: ShownDesign,
  { agents, listed, openTasks }: Facts,
  runs: Set<string>,
) {
  return (
    isOpen(design) ||
    openTasks.has(design.taskId) ||
    runs.has(design.builder.requestId) ||
    // Its bots speak for the agents that write and challenge it.
    agents.has(design.designer.agentId ?? "") ||
    agents.has(design.opinion?.by.agentId ?? "") ||
    listed.has(design.id) ||
    listed.has(design.opinion?.id ?? "") ||
    blockLaunches({ blocks: design.blocks }).some((id) => listed.has(id))
  );
}

// What the lists, the search, the links and the agents of a finished workflow need.
function shortForm(run: ShownRun, { listed }: Facts): ShownRun {
  const here = (ids: string[]) => ids.filter((id) => listed.has(id));
  const steps = run.steps
    .filter(
      (s) =>
        listed.has(s.requestId ?? "") ||
        s.review === "working" ||
        s.review === "unsure",
    )
    .map(({ id, requestId, review, endedAt }) => ({
      ...{ id, requestId, review, endedAt },
    }));
  const conflicts = here(run.conflicts?.requestIds ?? []);
  const updates = here(run.updates?.ids ?? []);
  const improved = run.improved
    ?.filter((i) => listed.has(i.requestId))
    .map((i) => ({ ...i, findings: [] }));
  const launched = (ids: string[]) => !!here(ids).length;
  // The check whose answer says what the owner still has to try.
  const toTry = toTryOf(run) ? lastCheck(run) : undefined;
  const checks = run.checks
    ?.filter(
      (check) =>
        check === toTry || launched(checkLaunches({ checks: [check] })),
    )
    .map((check) => {
      const { requestId, head, base, at, events, answer } = check;
      const told = check === toTry ? answer : undefined;
      return {
        ...{ requestId, head, base, at },
        ...(told && {
          answer: {
            ...{ kind: told.kind, at: told.at, reason: "" },
            toTry: told.toTry,
          },
        }),
        events: events.flatMap((e): Check["events"] => {
          if (told && e.kind === "merged") return [e];
          if (e.kind !== "sent") return [];
          const { text: _, ...sent } = e;
          return [sent];
        }),
      };
    });
  const blocks = run.blocks
    ?.filter((block) => launched(blockLaunches({ blocks: [block] })))
    .map(({ id, step, agentId, updatedAt, at, events }) => ({
      ...{ id, step, agentId, updatedAt, at, said: "", why: "" },
      events: events.flatMap((e) =>
        e.kind === "sent" ? [{ ...e, text: "", answers: undefined }] : [],
      ),
    }));
  let local = run.local;
  if (local) {
    const { end: _, ...rest } = local;
    local = { ...rest, sends: here(local.sends) };
  }
  const { id, projectId, taskId, repair, lessons, title, botId } = run;
  const { createdAt, dismissed, seen, pull, state, result } = run;
  return {
    ...{ id, projectId, taskId, repair, lessons, title, botId },
    ...{ createdAt, dismissed, seen, pull, state, result, steps },
    ...{ improved, local, checks, blocks },
    ...(conflicts.length && {
      conflicts: { by: run.conflicts!.by, requestIds: conflicts },
    }),
    ...(updates.length && {
      updates: { done: run.updates!.done, ids: updates },
    }),
  };
}

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Every launch ID that the kept snapshot names, also in a field that is new.
function named(value: unknown, found: Set<string>) {
  if (typeof value === "string") {
    if (uuid.test(value)) found.add(value);
  } else if (value && typeof value === "object")
    for (const part of Object.values(value)) named(part, found);
  return found;
}

// The workspace of the agent of each launch, for the agents that are listed.
function workspaces({ agents }: Pick<Snapshot, "agents">) {
  const all = new Map(agents.map((a) => [a.id, a.workspace?.id]));
  return (launch: Assignment) => all.get(agentOf(launch) ?? "");
}

// The launches that a page still needs, without what only the server reads.
function keptLaunches(
  found: Facts,
  rest: unknown,
  workspaceOf: ReturnType<typeof workspaces>,
) {
  const { assignments, listed, openTasks, broken, hasPull } = found;
  const mentioned = named(rest, new Set());
  return assignments
    .filter(
      (a) =>
        a.status === "pending" ||
        a.status === "uncertain" ||
        listed.has(a.requestId) ||
        openTasks.has(a.taskId ?? "") ||
        (!!a.prNumber && hasPull(a.projectId, a.prNumber)) ||
        (!!a.repair && broken(a.projectId)) ||
        mentioned.has(a.requestId),
    )
    .map((a) => {
      const { readyAt, marked, kinds, agentsBefore, ...launch } = a;
      const { instructions: _, ...short } = launch;
      // Its path is already with its agent. "." says so, and `withPaths` gives it back.
      return short.workspaceId !== undefined &&
        short.workspaceId === workspaceOf(a)
        ? { ...short, workspaceId: "." }
        : short;
    });
}

// Most agents work at the root of their workspace, so its path is sent only once. "" says
// that a path is the one before it, and `withPaths` gives it back.
const shortPaths = (agent: Agent): Agent => ({
  ...agent,
  ...(agent.checkout !== undefined &&
    agent.checkout === agent.cwd && { checkout: "" }),
  ...(agent.cwd !== undefined &&
    agent.cwd === agent.workspace?.id && { cwd: "" }),
});

// The paths and names that `forOverview` shortened, as the server has them. The page calls it on
// each answer, before anything reads it.
export function withPaths(data: Snapshot): Snapshot {
  const workspaceOf = workspaces(data);
  const moved = new Map(
    data.agents.flatMap(({ branch, remote }) =>
      branch && remote
        ? [[branch, { launch: branchLaunch(branch), local: branch, remote }]]
        : [],
    ),
  );
  return {
    ...data,
    ...(moved.size && {
      names: [...(data.names ?? []), ...moved.values()],
    }),
    agents: data.agents.map(({ remote: _, ...agent }) => {
      const cwd = agent.cwd === "" ? (agent.workspace?.id ?? "") : agent.cwd;
      return {
        ...agent,
        ...(cwd !== undefined && { cwd }),
        ...(agent.checkout === "" && { checkout: cwd }),
      };
    }),
    ...(data.assignments && {
      assignments: data.assignments.map((a) =>
        a.workspaceId === "." ? { ...a, workspaceId: workspaceOf(a) } : a,
      ),
    }),
  };
}

// The overview, or the page of a project, as a page gets it.
export function forOverview(data: Snapshot): Snapshot {
  const found = facts(data);
  const { assignments: _, workflows, designs, names, ...others } = data;
  // Only a branch on screen shows its other name. It also keeps no launch for itself.
  const pulls = new Set(data.prs.map((pr) => pr.branch));
  const branches = new Set([...pulls, ...data.agents.map((a) => a.branch)]);
  const shown = names?.filter((n) => branches.has(n.local));
  // Without a pull request, the name goes with its agent, which is shorter. The branch
  // says which launch it is, and `withPaths` puts the name back in the list.
  const moved = new Map(
    shown?.flatMap((n) =>
      n.remote && !pulls.has(n.local) && n.local === launchBranch(n.launch)
        ? [[n.local, n.remote]]
        : [],
    ),
  );
  const talks = new Set(data.agents.flatMap((a) => a.talk ?? []));
  const runs = workflows?.runs ?? [];
  const staying = new Set(
    runs.filter((run) => runStays(run, found, talks)).map((run) => run.id),
  );
  const keptDesigns = designs?.filter((d) => designStays(d, found, staying));
  // Without the run of its builder, a design would offer the steps to the code again.
  for (const design of keptDesigns ?? []) staying.add(design.builder.requestId);
  const whole: ShownRun[] = [];
  const shownRuns = runs.flatMap((run) => {
    if (!staying.has(run.id)) return [];
    if (!run.dismissed || found.openTasks.has(run.taskId ?? "")) {
      const { reports: _, ...open } = run;
      whole.push(open);
      return [open];
    }
    return [shortForm(run, found)];
  });
  // Their texts are only shown in the results of a project.
  const history = workflows?.history?.map((h) => ({ ...h, last: [] }));
  const launches =
    data.assignments &&
    keptLaunches(
      found,
      [others, keptDesigns, whole, workflows?.saved],
      workspaces(data),
    );
  return {
    ...others,
    ...(shown && { names: shown.filter((n) => !moved.has(n.local)) }),
    agents: data.agents.map((agent) => {
      // Once for each branch.
      const remote = moved.get(agent.branch ?? "");
      moved.delete(agent.branch ?? "");
      return { ...shortPaths(agent), remote };
    }),
    ...(launches && { assignments: launches }),
    ...(keptDesigns && { designs: keptDesigns }),
    ...(workflows && {
      workflows: { ...workflows, runs: shownRuns, history },
    }),
  };
}

// The launches of the steps, checks, blocks and messages of a workflow.
const launchesOf = (run: ShownRun) => [
  run.id,
  ...run.steps.flatMap((s) => s.requestId ?? []),
  ...(run.conflicts?.requestIds ?? []),
  ...(run.local?.sends ?? []),
  ...(run.updates?.ids ?? []),
  ...(run.improved ?? []).map((i) => i.requestId),
  ...checkLaunches(run),
  ...blockLaunches(run),
];

// What the history gives for a task, a launch, a workflow or a project.
export function historyFor(
  of: string,
  {
    runs,
    designs,
    assignments,
    projects,
  }: {
    runs: ShownRun[];
    designs: ShownDesign[];
    assignments: Assignment[];
    projects: Pick<DuckyProject, "id" | "sourceId">[];
  },
): History {
  const project = projects.find((p) => p.id === of);
  if (project) {
    const answers = historyOf(runs, projects).find(
      (h) => h.sourceId === project.sourceId,
    );
    const named = new Set(answers?.last.map((a) => a.runId));
    return {
      runs: runs.filter((r) => named.has(r.id)),
      ...{ designs: [], assignments: [] },
      answers,
    };
  }
  let found = runs.filter((r) => r.taskId === of);
  let shown = designs.filter((d) => d.taskId === of);
  const ids = new Set<string>();
  if (found.length || shown.length)
    for (const a of assignments)
      if (
        a.taskId === of ||
        found.some(
          (r) => r.projectId === a.projectId && r.pull?.number === a.prNumber,
        )
      )
        ids.add(a.requestId);
  if (!found.length && !shown.length) {
    // The ID of a launch or of a workflow.
    found = runs.filter((r) => launchesOf(r).includes(of));
    shown = designs.filter(
      (d) => d.id === of || found.some((r) => r.id === d.builder.requestId),
    );
    ids.add(of);
  }
  for (const run of found) launchesOf(run).forEach((id) => ids.add(id));
  for (const design of shown) {
    ids.add(design.id);
    if (design.opinion) ids.add(design.opinion.id);
    blockLaunches({ blocks: design.blocks }).forEach((id) => ids.add(id));
  }
  return {
    runs: found,
    designs: shown,
    // A task with launches but neither a workflow nor a design still has them.
    assignments: assignments.filter(
      (a) => ids.has(a.requestId) || a.taskId === of,
    ),
  };
}
