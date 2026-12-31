import { toolOf } from "../services/index.ts";
import { justLaunched } from "../shared/launch.ts";
import { plain } from "../shared/names.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { computerOf } from "../shared/places.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { ownsTask, taskRepository } from "../shared/tasks.ts";
import { type Chats } from "./chats.ts";
import { localReferences, referencesOf } from "./connections.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { describeAgents, type Catalog } from "./orchestrators/index.ts";
import { hashOf } from "./leads.ts";
import { type Projects } from "./services.ts";
import { awayFrom, linkedProjects } from "./linked.ts";
import { noteWaits } from "./overdue.ts";
import { type ReviewedIn } from "./reviews.ts";

// The new agents that Ducky started.
export type Starts = ReturnType<Projects["starts"]>;

// Finds the task and the launch of each agent.
export function createAgents(
  projects: Projects,
  orchestrators: ToolReads[],
  markChats: Chats["mark"],
  reviewedIn: ReviewedIn,
) {
  // Anyone can mention an issue. It is a task only in a repository that is linked.
  const isTask = (id: string) =>
    !taskRepository(id) ||
    projects
      .list()
      .some(
        (p) =>
          ownsTask(p, id) ||
          (p.services.tasks.hadIssues &&
            taskRepository(id) === p.repository.toLowerCase()),
      );
  // The agents that Ducky started. Read it after `assignedAgents`, which finds those of the
  // launches that nobody confirmed.
  const startedAgents = () => new Set(projects.starts().map((s) => s.agentId));
  function assignedAgents(
    found: Agent[],
    assignments: Assignment[],
    catalog: Catalog,
    // For the page of this project.
    project?: Pick<DuckyProject, "id" | "workspaceId">,
    // For several projects in a row, because each read goes over every launch.
    known?: Starts,
  ) {
    const { errors, older } = catalog;
    // An old answer teaches nothing new about a launch.
    const isOld = (id?: string) =>
      found.some(
        (a) =>
          a.id === id &&
          ([...errors, ...older].includes(a.orchestrator) ||
            awayFrom(catalog, computerOf(id), a.orchestrator)),
      );
    // Several conversations can start in one main folder, also for two projects. Only
    // a launch that nobody confirmed needs this, so the launches are read once for it.
    let launches: Assignment[] | undefined;
    const allLaunches = () => (launches ??= projects.allAssignments());
    const globalRuns = projects.globalRuns();
    // The title of an agent that Ducky started can have the one of its task, which can
    // name any pull request. Only its launch knows the right one.
    const starts = known ?? projects.starts();
    const misleads = ({ id, launchId, prNumber, prVia }: Agent) => {
      if (prVia !== "title") return false;
      const start = starts.find((s) =>
        s.agentId ? s.agentId === id : s.requestId === launchId,
      );
      return !!start && start.prNumber !== prNumber;
    };
    const inventory = found.map((agent) => ({
      ...agent,
      ...(misleads(agent) && { prNumber: undefined, prVia: undefined }),
      account: agent.account ?? projects.agentAccount(agent.id),
      taskId: agent.taskId && isTask(agent.taskId) ? agent.taskId : undefined,
    }));
    const only = (matches: (agent: Agent) => boolean) => {
      const found = inventory.filter(matches);
      return found.length === 1 ? found[0].id : undefined;
    };
    const isTaken = ({ id, chat }: Agent) =>
      !!chat ||
      allLaunches().some((a) => !a.existingAgentId && a.agentId === id);
    const isIn = (agent: Agent, a: Assignment) =>
      agent.workspace?.id === a.worktreeId &&
      agent.orchestrator === a.orchestrator &&
      agent.provider.split("/")[0] === a.provider;
    // With `launchFromBranch`, the branch of a shared worktree has the launch ID of
    // another agent, or none. The agent of this launch is the one that appeared there since.
    const appeared = (agent: Agent, a: Assignment) =>
      isIn(agent, a) && justLaunched(a) && !a.agentsBefore?.includes(agent.id);
    // It can be the agent of another launch that waits for its own too.
    const isDoubtful = (agent: Agent, { requestId }: Assignment) =>
      allLaunches().some(
        (a) =>
          a.requestId !== requestId &&
          !a.agentId &&
          !a.existingAgentId &&
          appeared(agent, a),
      );
    const joined = (a: Assignment) =>
      only(
        (agent) =>
          (toolOf(a.orchestrator).launchFromBranch
            ? appeared(agent, a) && !isDoubtful(agent, a)
            : isIn(agent, a) && agent.launchId === a.requestId) &&
          !isTaken(agent),
      );
    // Several agents of one worktree can have its launch ID. Ducky then cannot tell which
    // one it started, so the launch stays unconfirmed.
    const launched = (
      requestId: string,
      matches: (agent: Agent) => boolean = () => true,
    ) => only((agent) => agent.launchId === requestId && matches(agent));
    const runs = globalRuns.map((run) => {
      const agentId = run.agentId ?? launched(run.requestId);
      if (agentId && !run.agentId && !isOld(agentId))
        projects.confirmGlobal(run.requestId, agentId);
      return { ...run, agentId };
    });
    const started = new Map(
      assignments
        .filter((a) => !a.agentId && !a.existingAgentId)
        .map((a) => [
          a,
          a.worktreeId
            ? joined(a)
            : launched(
                // The worktree of a designer has the branch of its builder.
                (toolOf(a.orchestrator).launchFromBranch && a.branchOf) ||
                  a.requestId,
                (agent) =>
                  !(a.branchOf && isTaken(agent)) &&
                  // Another tool can read the same launch ID in the branch.
                  a.orchestrator === agent.orchestrator &&
                  (!agent.taskId || agent.taskId === a.taskId) &&
                  agent.provider.split("/")[0] === a.provider,
              ),
        ]),
    );
    const rows = inventory.flatMap((row) => {
      const agent = {
        ...row,
        taskId:
          row.taskId ??
          runs.find((r) => r.agentId === row.id && r.taskId)?.taskId ??
          undefined,
      };
      const given = assignments.filter(
        (a) =>
          a.agentId === agent.id &&
          (!a.workspaceId || agent.workspace?.id === a.workspaceId),
      );
      let record = assignments.find(
        (a) => given.includes(a) || started.get(a) === agent.id,
      );
      if (!record)
        return !project ||
          agent.workspace?.id === project.workspaceId ||
          agent.chat === project.id
          ? [agent]
          : [];
      if (
        !record.agentId ||
        !record.workspaceId ||
        (record.worktreeId && !record.listed)
      ) {
        // The stored record is shared, so its change is a copy. The caller sees it too.
        const at = assignments.indexOf(record);
        record = assignments[at] = {
          ...record,
          agentId: agent.id,
          workspaceId: agent.workspace?.id,
          status: "started",
          ...(record.worktreeId && { listed: true }),
        };
        if (!isOld(agent.id)) projects.confirm(record);
      }
      return [
        {
          ...agent,
          launchId: record.requestId,
          // PR feedback names no task. The agent keeps the last one it was given.
          taskId:
            record.taskId ??
            given.find((a) => a.taskId)?.taskId ??
            agent.taskId,
          prNumber: record.prNumber,
          prRepository: record.prNumber
            ? projects.list().find((p) => p.id === record.projectId)?.repository
            : undefined,
        },
      ];
    });
    // Read after the launches above were confirmed.
    const unnamed = new Map(
      (known ?? projects.starts()).flatMap((s) =>
        s.agentId && s.unnamed ? [[s.agentId, s]] : [],
      ),
    );
    // The answer of the tool can be lost, or the owner can give the name there.
    const isUnnamed = ({ id, title }: Agent): true | undefined => {
      const start = unnamed.get(id);
      if (!start) return;
      if (hashOf(plain(title)) !== start.unnamed) return true;
      projects.setNamed(start.requestId);
    };
    // Again, because a launch above can be one that nobody confirmed until now.
    return markChats(rows, catalog)
      .filter(({ chat }) => !project || !chat || chat === project.id)
      .map((agent) => ({
        ...agent,
        unnamed: isUnnamed(agent),
      }));
  }
  // Every agent with its task, whatever its project.
  async function linkedAgents(catalog: Catalog) {
    const { shown: visible, unavailable } = linkedProjects(projects, catalog);
    const found = await describeAgents(catalog);
    const requests = await localReferences(
      orchestrators,
      found.filter((a) => !a.launchId),
      isTask,
    );
    // Read after the wait, because a launch can change its record meanwhile.
    // The agents of a project that is not found for now keep their launch.
    const assignments = [
      ...visible,
      ...unavailable.filter((p) => p.reason !== "removed"),
    ].flatMap((p) => projects.assignments(p.id));
    const rows = assignedAgents(found, assignments, catalog);
    const refs = referencesOf(requests, rows);
    const taskIn = (agent: Agent, references: typeof refs) => {
      const ref = references.get(agent.id);
      return agent.taskId ?? (ref && "taskId" in ref ? ref.taskId : undefined);
    };
    const taskOf = (agent: Agent) => taskIn(agent, refs);
    // A reused agent works in a new worktree, so the work in its own one still
    // belongs to the task it started with.
    const reused = new Set(assignments.map((a) => a.existingAgentId));
    const first = assignedAgents(
      found,
      assignments.filter((a) => !a.existingAgentId),
      catalog,
    ).filter((a) => reused.has(a.id));
    const firstRefs = referencesOf(requests, first);
    const firstTasks = new Map(first.map((a) => [a.id, taskIn(a, firstRefs)]));
    const workTaskOf = (agent: Agent) =>
      firstTasks.has(agent.id) ? firstTasks.get(agent.id) : taskOf(agent);
    return {
      ...{ visible, unavailable },
      // After the launches above were confirmed.
      assignments: noteWaits(projects, assignments, catalog, Date.now()),
      ...{ rows, refs, taskOf, workTaskOf, started: startedAgents() },
      reviewedIn: reviewedIn(),
    };
  }
  return { isTask, assignedAgents, linkedAgents, startedAgents };
}

export type Agents = ReturnType<typeof createAgents>;
