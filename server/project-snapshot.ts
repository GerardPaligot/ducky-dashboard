// The strict view of one project, which decisions and the page of a project build on.
import { type Agent } from "../shared/schema/agents.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { snapshot, type Snapshot } from "../shared/schema/snapshot.ts";
import { tasksIn } from "../services/index.ts";
import { type Agents, type Starts } from "./agents.ts";
import { connect, localReferences } from "./connections.ts";
import { type Latest } from "./latest.ts";
import { rootAt } from "./located.ts";
import { saveList } from "./lists.ts";
import { seenBy } from "./linked.ts";
import { toolErrors } from "./messages.ts";
import {
  cleanCheckout,
  describeAgents,
  type Catalog,
} from "./orchestrators/index.ts";
import { examinerOf } from "./publish.ts";
import { type Services } from "./services.ts";
import { quietly } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";

// The pull requests of an open project are not older than this, unless Ducky was slowed
// down.
const readLately = 120_000;

export function createProjectSnapshot(
  services: Services,
  stores: Stores,
  {
    assignedAgents,
    startedAgents,
    isTask,
  }: Pick<Agents, "assignedAgents" | "startedAgents" | "isTask">,
  latest: Latest,
  csrf: string,
  lastKnown: (list: PR[]) => PR[],
  withUnlistedPRs: (
    data: Snapshot,
  ) => Promise<{ data: Snapshot; unchecked: Set<string> }>,
) {
  const { projects } = stores;
  const examiner = examinerOf(services.git);
  // Tells whether each checkout is clean, as the last examination found it.
  async function readClean({ git }: Catalog, root: string, rows: Agent[]) {
    const [trees, origin] = await Promise.all([
      git.worktrees(root),
      git.originState(root),
    ]);
    return async (agent: Agent) => {
      const path = agent.checkout ?? "";
      const tree = trees.get(path);
      if (!tree) return cleanCheckout(services.git, agent.cwd!);
      const place = { path, head: tree.head, origin };
      return !(await examiner.changes(place, rows, quietly));
    };
  }
  // The agents of a project, and what they say about its tasks and its pull requests.
  async function agentsIn(
    project: LinkedProject,
    catalog: Catalog,
    starts?: Starts,
  ) {
    const inventory = await describeAgents(catalog, project.sourceId);
    const assignments = projects.assignments(project.id);
    const rows = assignedAgents(
      inventory,
      assignments,
      catalog,
      project,
      starts,
    );
    const active = assignments.filter(
      (a) => a.status === "started" || a.status === "uncertain",
    );
    return {
      ...{ assignments, rows },
      taskIds: active.flatMap((a) => (a.taskId ? [a.taskId] : [])),
      hints: {
        prNumbers: active.flatMap((a) => (a.prNumber ? [a.prNumber] : [])),
        branches: rows.flatMap((a) =>
          a.branchRepository && a.branch ? [a.branch] : [],
        ),
      },
    };
  }
  // Only a page may set `older`, as in readProjectSources.
  async function projectSnapshot(
    project: LinkedProject,
    catalog: Catalog,
    older = false,
  ): Promise<Snapshot> {
    const { assignments, hints, rows, taskIds } = await agentsIn(
      project,
      catalog,
    );
    const isClean = older
      ? await readClean(catalog, rootAt(projects, project), rows).catch(
          () => undefined,
        )
      : undefined;
    const clean = new Map<string, Promise<boolean>>();
    await Promise.all(
      rows.map(async (agent) => {
        if (
          !agent.reusable ||
          !agent.cwd ||
          !["idle", "done"].includes(agent.status)
        )
          return;
        const check =
          clean.get(agent.cwd) ??
          (isClean?.(agent) ?? cleanCheckout(services.git, agent.cwd)).catch(
            () => false,
          );
        clean.set(agent.cwd, check);
        agent.reusable = await check;
      }),
    );
    const refs = await localReferences(
      services.orchestrators,
      rows.filter((a) => !a.launchId),
      isTask,
    );
    const data = await services.readProjectSources(
      project.tasks,
      project.repository,
      taskIds,
      hints,
      older,
    );
    // A list that failed or is paused is not the latest one.
    if (
      !data.errors[tasksIn(project.tasks).errors] &&
      !project.services.tasks.pausedAt
    )
      saveList(stores, project.id, data.tasks);
    const result = {
      ...data,
      tasks: latest.tasks(data.tasks),
      prs: lastKnown(data.prs),
      errors: {
        ...data.errors,
        ...toolErrors(seenBy(project, catalog)),
      },
      assignments,
      agents: rows,
      projects: [project],
      csrf,
    };
    const readAt = older ? services.pullsReadAt(project.repository) : undefined;
    const { data: complete } = await withUnlistedPRs({
      ...result,
      pullsReadAt:
        readAt && Date.now() - readAt > readLately
          ? new Date(readAt).toISOString()
          : undefined,
      agents: connect(result, refs, startedAgents()),
    });
    return snapshot.parse(complete);
  }
  return { agentsIn, projectSnapshot };
}
