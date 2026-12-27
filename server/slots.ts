import { sep } from "node:path";
import { checkState, lastCheck } from "../shared/final.ts";
import { justLaunched } from "../shared/launch.ts";
import { limitsOf, noPlaceFor } from "../shared/limits.ts";
import { pausedNote } from "../shared/plans.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Queue } from "../shared/schema/limits.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { reviewersOfRun } from "../shared/workflows.ts";
import { hiddenIn } from "./linked.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Projects } from "./services.ts";
import { createStarts } from "./starts.ts";
import { type Stores } from "./storage/index.ts";

export const silent = (catalog: Catalog, tool: OrchestratorId) =>
  catalog.errors.includes(tool) || catalog.absent.includes(tool);

const isWorking = ({ status }: Catalog["agents"][number]) =>
  ["running", "waiting"].includes(status);

// The message of a workflow that asks for the pull request, in the shape of the other
// messages to an agent.
export function openingOf(
  { id, next, state }: Run,
  projects: Projects,
): Assignment | undefined {
  const sent = next.open && projects.publication(next.open.requestId);
  const code = sent && projects.assignment(id);
  if (!code) return;
  const { requestId, agentId, previousUpdate, createdAt, status } = sent;
  const opening = { ...code, requestId, previousUpdate, createdAt, status };
  return {
    ...opening,
    ...{ agentId: undefined, existingAgentId: agentId, planned: undefined },
    // What the agent does since is other work. After a stop, it goes on.
    ended:
      sent.done ||
      state.kind === "ready" ||
      ["review", "fix", "final", "conflicts"].includes(state.step) ||
      undefined,
  };
}

// How many agents the step of a run still has to start.
export function toStart(run: Run, projects: Projects) {
  const { next, settled = 0, state } = run;
  if (state.kind !== "waiting") return 0;
  const missing = ({ requestId }: { requestId: string }) =>
    !projects.assignment(requestId);
  const { open, fix, conflicts } = next;
  switch (state.step) {
    case "code":
      return 0;
    case "open":
      return open && !projects.publication(open.requestId) ? 1 : 0;
    case "review":
      return reviewersOfRun(run).filter(missing).length;
    case "fix":
      return fix && missing(fix) ? 1 : 0;
    case "final": {
      const last = lastCheck(run);
      const at = last && checkState(last);
      if (at?.kind === "checking") return missing(last!) ? 1 : 0;
      return at?.kind === "sent" && missing(at) ? 1 : 0;
    }
    case "conflicts": {
      // A fix that is not settled goes on.
      const started = (conflicts?.requestIds ?? []).filter((id) =>
        projects.assignment(id),
      );
      return started.length > settled ? 0 : 1;
    }
  }
}

// Why a start has no place now.
export type Held = { by: NonNullable<Queue["by"]>; note: string };

// The places of the agents that Ducky starts without a click. The plans and the
// workflows share them.
export function createSlots({
  limits,
  plans,
  projects,
  roadmaps,
  workflows,
}: Pick<Stores, "limits" | "plans" | "projects" | "roadmaps" | "workflows">) {
  const starts = createStarts({ plans, roadmaps });
  // An unconfirmed start keeps its place until the owner looked at it.
  const isOpen = ({ requestId, workflow }: Assignment) => {
    const run = workflow && workflows.run(workflow);
    return !!starts.get(requestId) || (!!run && !run.dismissed);
  };

  // Its agent may still work. After some minutes without its project, it is gone.
  const unseen = (record: Assignment, catalog: Catalog) =>
    silent(catalog, record.orchestrator) ||
    ["silent", "checking"].includes(
      hiddenIn(projects, catalog, record)?.kind ?? "",
    );

  const checkoutsOf = () =>
    new Map(projects.all().map((project) => [project.id, project.sourceId]));

  // The launch that started each agent, without the messages that it got since.
  const launchOf = () =>
    new Map(
      projects
        .allAssignments()
        .flatMap(({ agentId, existingAgentId, requestId }) =>
          agentId && !existingAgentId ? [[agentId, requestId]] : [],
        ),
    );

  function takesPlace(
    record: Assignment,
    catalog: Catalog,
    launches: ReturnType<typeof launchOf>,
  ) {
    const { requestId, agentId, existingAgentId, workspaceId, worktreeId } =
      record;
    // Several launches can work in one worktree, and each one takes its own place.
    const isOther = (id?: string) =>
      !!id && (launches.get(id) ?? requestId) !== requestId;
    if (existingAgentId) {
      if (record.ended) return false;
      const agent = catalog.agents.find((a) => a.id === existingAgentId);
      if (!agent) return unseen(record, catalog) || justLaunched(record);
      return (
        isWorking(agent) ||
        (agent.updatedAt === record.previousUpdate && justLaunched(record))
      );
    }
    // Every chat in the same Orca worktree has the same launch ID.
    const agents = catalog.agents.filter(
      (a) => a.id === agentId || (a.launchId === requestId && !isOther(a.id)),
    );
    if (agents.some(isWorking)) return true;
    if (agents.some((a) => !agentId || a.id === agentId)) return false;
    // Agents of removed projects are only here.
    if (
      workspaceId &&
      catalog.working.some(
        ({ path, agentId: id }) =>
          // In the worktree of another agent, only its own agent counts, if it is known.
          (worktreeId && agentId && id ? id === agentId : !isOther(id)) &&
          (path === workspaceId || path.startsWith(workspaceId + sep)),
      )
    )
      return true;
    if (unseen(record, catalog)) return !record.ended;
    return justLaunched(record) || (!agentId && isOpen(record));
  }

  // The new agents, without the messages to one that exists. A message has its own end.
  const started = () => projects.unattended().filter((a) => !a.existingAgentId);

  // The checkout of each agent that takes a place now. One agent can have several
  // messages.
  function placesOf(catalog: Catalog, runs: Run[], except?: string) {
    const checkouts = checkoutsOf();
    const launches = launchOf();
    return new Map(
      [
        ...projects.unattended(),
        ...runs.flatMap((run) => openingOf(run, projects) ?? []),
      ]
        .filter(
          (a) => a.requestId !== except && takesPlace(a, catalog, launches),
        )
        .map((a) => [
          a.agentId ?? a.existingAgentId ?? a.requestId,
          checkouts.get(a.projectId),
        ]),
    );
  }

  // The plans, the steps of the roadmaps and the runs that waited for a place, the
  // longest first.
  function waiting(runs: Run[]) {
    const planned = starts
      .list()
      .flatMap(({ createdAt, id, request, state }) =>
        state.kind === "waiting" && state.queue && !projects.assignment(id)
          ? [{ ...state.queue, id, createdAt, count: 1, of: request.projectId }]
          : [],
      );
    const running = runs.flatMap((run) => {
      const { createdAt, dismissed, id, projectId, state } = run;
      if (dismissed || state.kind !== "waiting" || !state.queue) return [];
      const count = toStart(run, projects);
      return [{ ...state.queue, id, createdAt, count, of: projectId }];
    });
    // Several can begin to wait at once.
    const rank = (w: { since: string; createdAt: string; id: string }) =>
      w.since + w.createdAt + w.id;
    return [...planned, ...running].sort((a, b) =>
      rank(a) < rank(b) ? -1 : 1,
    );
  }

  return {
    // How many agents of a checkout can still start without a click.
    free(catalog: Catalog, sourceId: string): number | "no limit" {
      const known = limits.get();
      const places = [...placesOf(catalog, workflows.runs()).values()];
      const { running = Infinity } = limitsOf(known, sourceId);
      const mac = known.running === "none" ? Infinity : known.running;
      const free = Math.min(
        mac - places.length,
        running - places.filter((place) => place === sourceId).length,
      );
      return free === Infinity ? "no limit" : Math.max(0, free);
    },
    // Whether an agent may still take a place.
    inUse: () => started().some((a) => !a.ended),
    // Remembers which agents are at rest, for when their tool does not answer.
    settle(catalog: Catalog) {
      const launches = launchOf();
      for (const record of started()) {
        if (
          silent(catalog, record.orchestrator) ||
          hiddenIn(projects, catalog, record)
        )
          continue;
        const ended = !takesPlace(record, catalog, launches);
        if (ended !== !!record.ended) projects.confirm({ ...record, ended });
      }
    },
    // What holds back a start, however ready it is.
    held(
      catalog: Catalog,
      // Its request, and the plan or the run that it belongs to.
      { id, owner, sourceId }: { id: string; owner: string; sourceId: string },
    ): Held | undefined {
      if (plans.paused()) return { by: "switch", note: pausedNote };
      const checkouts = checkoutsOf();
      // Each read parses every run that is kept.
      const runs = workflows.runs();
      const places = placesOf(catalog, runs, id);
      const queue = waiting(runs);
      const own = queue.findIndex((w) => w.id === owner);
      // With its own record, it already passed those that waited longer. Only its tool
      // makes it wait now.
      const isReserved = projects.assignment(id) ?? projects.publication(id);
      const earlier = isReserved
        ? []
        : queue
            .slice(0, own < 0 ? undefined : own)
            // One that something else holds back keeps nobody waiting. But it can be
            // ready again at the same check as this one, so it counts until this one
            // was refused once.
            .filter((w) => w.by || !queue[own]?.by)
            .flatMap(({ count, of }) => {
              const place = checkouts.get(of);
              return place ? Array<string>(count).fill(place) : [];
            });
      return noPlaceFor(sourceId, limits.get(), [...places.values()], earlier);
    },
  };
}

export type Slots = ReturnType<typeof createSlots>;
