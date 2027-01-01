import { justLaunched, launchBranch } from "../shared/launch.ts";
import { computerOf, type ComputerId } from "../shared/places.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { nameIn } from "./elsewhere.ts";
import { awayFrom } from "./linked.ts";
import { rootAt } from "./located.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";
import { silent } from "./slots.ts";
import { createStarts } from "./starts.ts";
import { type Stores } from "./storage/index.ts";

// A start on another computer whose answer got lost, for example because the connection broke.
// Ducky looks there before it says something about it, and starts it again only when nothing
// of it is there. On this Mac, the owner looks.

// `asks` when only the owner can tell, and `nothing` when no agent is there and no check can
// start it again.
type Found = "asks" | "nothing";

// How long the computer has to be back before a missing agent counts as not started. The start
// has a limit of 2 minutes in the helper there, whose clock stops while the computer sleeps, so
// the old command can still make its agent just after. The rest is for the agent tool itself.
const backFor = 5 * 60_000;

// The starts that a tool did not answer yet, in this process.
const running = new Set<string>();

export async function whileStarting<T>(
  requestId: string,
  start: () => Promise<T>,
): Promise<T> {
  running.add(requestId);
  try {
    return await start();
  } finally {
    running.delete(requestId);
  }
}

type Unsure = Assignment & { computer: ComputerId };

// A message is never sent again, so it is not one of these.
const isUnclear = (record: Assignment): record is Unsure =>
  !!record.computer &&
  record.status === "uncertain" &&
  !record.agentId &&
  !record.existingAgentId &&
  !record.terminal;

export function createUnclear(
  services: Pick<Services, "computers" | "git">,
  stores: Pick<
    Stores,
    | "designs"
    | "ownBots"
    | "plans"
    | "projects"
    | "roadmaps"
    | "splits"
    | "workflows"
  >,
  directory: Directory,
) {
  const { designs, projects, workflows } = stores;
  const starts = createStarts(stores);
  // The answers of this process. After a restart, Ducky looks again.
  const known = new Map<string, Found>();

  // The only agent that can be its own, or whether there is something else of it. Rejects when
  // Git there does not answer.
  async function look(record: Unsure, catalog: Catalog) {
    const { agentsBefore, branchOf, computer, orchestrator, requestId } =
      record;
    const taken = new Set(projects.starts().map((s) => s.agentId));
    // The worktree of a designer has the branch of its builder.
    const launches = [requestId, ...(branchOf ? [branchOf] : [])];
    const agents = catalog.agents.filter(
      (a) =>
        a.orchestrator === orchestrator &&
        computerOf(a.id) === computer &&
        !taken.has(a.id) &&
        (record.worktreeId
          ? a.workspace?.id === record.worktreeId &&
            !agentsBefore?.includes(a.id)
          : launches.includes(a.launchId ?? "")),
    );
    if (agents.length === 1) return agents[0];
    if (agents.length || record.worktreeId) return agents.length > 0;
    const project = projects.all().find((p) => p.id === record.projectId);
    if (!project) return true;
    // An agent tool can make the worktree before its agent.
    const root = rootAt(projects, project, record);
    const branch = launchBranch(branchOf ?? requestId);
    return (await services.git.branchesOf(root, branch)).length > 0;
  }

  // Gives the ID free, for the check that then starts it again. False when none does.
  function release({ requestId, workflow }: Unsure) {
    const start = starts.startedBy(requestId);
    if (start) {
      projects.release(requestId);
      // The start makes them again.
      workflows.forget(start.id);
      designs.forget(requestId);
      return true;
    }
    const run =
      workflow && workflow !== requestId ? workflows.run(workflow) : undefined;
    if (!run || run.dismissed || run.state.kind !== "waiting") return false;
    projects.release(requestId);
    return true;
  }

  return {
    // Undefined for a start that Ducky knows about, and for one on this Mac.
    of: (record: Assignment): Found | "wait" | undefined =>
      isUnclear(record) ? (known.get(record.requestId) ?? "wait") : undefined,
    why: (record: Assignment) =>
      `Nothing was started on ${nameIn(services, record.computer)}. Start it again.`,
    // Before the checks, which then start again what is not there.
    async settle() {
      const open = projects
        .allAssignments()
        .filter(isUnclear)
        .filter(
          (a) =>
            !known.has(a.requestId) &&
            !running.has(a.requestId) &&
            !justLaunched(a),
        );
      if (!open.length) return;
      // Older answers can be from before its agent.
      const catalog = await directory("every");
      for (const record of open) {
        const { computer, orchestrator, requestId } = record;
        if (
          awayFrom(catalog, computer, orchestrator) ||
          silent(catalog, orchestrator)
        )
          continue;
        const found = await look(record, catalog).catch(() => undefined);
        // Ducky looks again at the next check.
        if (found === undefined) continue;
        const now = projects.assignment(requestId);
        if (!now || !isUnclear(now)) continue;
        const isBack =
          Date.now() - (services.computers?.backAt(computer) ?? 0) >= backFor;
        if (typeof found !== "object" && !isBack) continue;
        if (typeof found === "object")
          projects.confirm({
            ...{ ...now, agentId: found.id, workspaceId: found.workspace?.id },
            ...{ status: "started", ...(now.worktreeId && { listed: true }) },
          });
        else if (found) known.set(requestId, "asks");
        else if (!release(now)) known.set(requestId, "nothing");
      }
    },
  };
}

export type Unclear = ReturnType<typeof createUnclear>;
